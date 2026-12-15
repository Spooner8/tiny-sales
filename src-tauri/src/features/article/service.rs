use std::collections::HashSet;

use sqlx::SqlitePool;
use uuid::Uuid;

use crate::error::AppError;
use crate::features::product_subgroup::repository::ProductSubgroupRepository;
use crate::features::product_group::repository::ProductGroupRepository;

use super::model::{
    variant_name, Article, ArticleOption, NewArticle, NewArticleComponentLink, NewArticleVariants,
    ProductOptionGroup, ProductRestructure, UpdateArticle,
};
use super::repository::ArticleRepository;

/// Business rules for articles: validation, generating a unique scan
/// code, and making sure the referenced product group / subgroup /
/// component articles exist and fit together (components must be marked
/// as finishings).
/// Places at the checkout: 4 × 2 buttons.
pub const MAX_FAVORITES: usize = 8;

pub struct ArticleService;

impl ArticleService {
    pub async fn list(pool: &SqlitePool) -> Result<Vec<Article>, AppError> {
        ArticleRepository::list(pool).await
    }

    pub async fn create(pool: &SqlitePool, input: NewArticle) -> Result<Article, AppError> {
        Self::validate(
            pool,
            &input.name,
            input.product_group_id,
            input.product_subgroup_id,
            input.price_cents,
            input.stock,
            input.discount_percent,
            None,
            &input.component_links,
        )
        .await?;
        let code = Self::generate_unique_code(pool).await?;
        ArticleRepository::create(pool, &code, &input).await
    }

    pub async fn update(pool: &SqlitePool, mut input: UpdateArticle) -> Result<Article, AppError> {
        Self::validate(
            pool,
            &input.name,
            input.product_group_id,
            input.product_subgroup_id,
            input.price_cents,
            input.stock,
            input.discount_percent,
            Some(input.id),
            &input.component_links,
        )
        .await?;
        // Unmarking would leave links to an article that can no longer be
        // picked as a finishing, and those articles could not be saved.
        if !input.is_finishing {
            let uses = ArticleRepository::count_component_uses(pool, input.id).await?;
            if uses > 0 {
                return Err(AppError::Validation(format!(
                    "Veredelung kann nicht entfernt werden: {uses} Artikel verwenden diesen Artikel noch als Veredelung"
                )));
            }
        }
        let current = ArticleRepository::find_by_id(pool, input.id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Artikel {} nicht gefunden", input.id)))?;
        // The base article defines the product: what can be ordered and
        // which variants are taken off. It stays without options.
        let is_base = current.variant_group_id.is_some() && current.options.is_empty();
        if is_base && input.leave_variant_group {
            return Err(AppError::Validation(format!(
                "«{}» ist der Basisartikel des Produkts und kann nicht herausgelöst werden",
                current.name
            )));
        }
        if is_base && !input.option_value_ids.is_empty() {
            return Err(AppError::Validation(
                "Der Basisartikel bleibt ohne Optionen: neue Varianten unter «Varianten» anlegen".into(),
            ));
        }
        if !is_base && !input.variant_states.is_empty() {
            return Err(AppError::Validation("Varianten werden im Basisartikel gestrichen".into()));
        }
        // A stand-alone article only gets options by creating variants.
        if input.leave_variant_group || (input.option_value_ids.is_empty() && current.variant_group_id.is_none()) {
            input.option_value_ids.clear();
            return ArticleRepository::update(pool, &input, None, &ProductRestructure::default()).await;
        }

        // A variant without options is the product's base article.
        let mut options = resolve_options(pool, &input.option_value_ids).await?;
        let mut restructure = ProductRestructure::default();
        let base_name = input.name.trim().to_string();
        if let Some(group_id) = current.variant_group_id {
            let others = ArticleRepository::list_variant_group(pool, group_id).await?;
            let key = option_values_key(&options);
            if let Some(twin) = others.iter().find(|a| a.id != input.id && option_values_key(&a.options) == key) {
                return Err(AppError::Validation(twin_message(twin)));
            }
            // All variants of a product have the same option groups, in the
            // order the base article sets; a variant only changes its values.
            let mut structure = product_structure(others.iter().filter(|a| a.id != input.id));
            if !options.is_empty() && !structure.is_empty() {
                let mut expected: Vec<i64> = structure.iter().map(|(id, _)| *id).collect();
                let mut given: Vec<i64> = options.iter().map(|o| o.option_group_id).collect();
                expected.sort_unstable();
                given.sort_unstable();
                if expected != given {
                    return Err(AppError::Validation(format!(
                        "Alle Varianten von «{}» haben die Variantengruppen {}",
                        current.variant_base_name.as_deref().unwrap_or(&base_name),
                        structure.iter().map(|(_, name)| name.as_str()).collect::<Vec<_>>().join(", ")
                    )));
                }
                options.sort_by_key(|o| structure.iter().position(|(id, _)| *id == o.option_group_id));
                input.option_value_ids = options.iter().map(|o| o.option_value_id).collect();
            }
            if options.is_empty() {
                // A placeholder for what is ordered; it never has stock.
                input.stock = 0;
                if !input.product_option_groups.is_empty() {
                    restructure = plan_restructure(pool, &structure, &input.product_option_groups).await?;
                    let by_id = ArticleRepository::option_values_by_id(pool, &restructure.new_option_value_ids).await?;
                    for id in &restructure.new_option_value_ids {
                        let option = &by_id[id];
                        structure.push((option.option_group_id, option.option_group_name.clone()));
                        // Orderable, the base article stays so in the new group.
                        if input.base_orderable {
                            input.base_offered_value_ids.push(*id);
                        }
                    }
                }
                validate_base_offer(pool, &structure, input.base_orderable, &input.base_offered_value_ids).await?;
                for state in &input.variant_states {
                    if !others.iter().any(|a| a.id == state.article_id && a.id != input.id && !a.options.is_empty()) {
                        return Err(AppError::Validation(format!(
                            "Artikel {} ist keine Variante dieses Produkts",
                            state.article_id
                        )));
                    }
                }
            }
        }
        input.name = variant_name(&base_name, &options);
        ArticleRepository::update(pool, &input, Some(&base_name), &restructure).await
    }

    /// Creates further variants of an article; returns the new articles. A
    /// source without options is (or becomes) the product's base article,
    /// and a variant without options is a new base article.
    pub async fn create_variants(pool: &SqlitePool, input: NewArticleVariants) -> Result<Vec<Article>, AppError> {
        let source = ArticleRepository::find_by_id(pool, input.source_article_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Artikel {} nicht gefunden", input.source_article_id)))?;
        let base_name = input.base_name.trim();
        if base_name.is_empty() {
            return Err(AppError::Validation("Name darf nicht leer sein".into()));
        }
        let source_options = resolve_options(pool, &input.source_option_value_ids).await?;
        if input.variants.is_empty() {
            return Err(AppError::Validation("Keine Varianten zum Anlegen".into()));
        }
        let siblings = match source.variant_group_id {
            Some(group_id) => ArticleRepository::list_variant_group(pool, group_id)
                .await?
                .into_iter()
                .filter(|a| a.id != source.id)
                .collect(),
            None => Vec::new(),
        };

        // All variants of a product have the same option groups in the same
        // order: the source's, another variant's or else the first new one's.
        let mut resolved = Vec::with_capacity(input.variants.len());
        for variant in &input.variants {
            resolved.push(resolve_options(pool, &variant.option_value_ids).await?);
        }
        let structure: Vec<ArticleOption> = Some(&source_options)
            .filter(|options| !options.is_empty())
            .or_else(|| structure_variant(siblings.iter()).map(|a| &a.options))
            .or_else(|| resolved.iter().find(|options| !options.is_empty()))
            .cloned()
            .ok_or_else(|| {
                AppError::Validation("Varianten brauchen mindestens eine Variantengruppe, z.B. Farbe".into())
            })?;
        let order: Vec<i64> = structure.iter().map(|o| o.option_value_id).collect();

        // Every article of the product, the new ones included, needs its own
        // combination of values, otherwise their names would be the same;
        // so there is one base article at most.
        let mut taken: HashSet<String> = siblings.iter().map(|a| option_values_key(&a.options)).collect();
        if !taken.insert(option_values_key(&source_options)) {
            return Err(AppError::Validation(match source_options.is_empty() {
                true => "Das Produkt hat bereits einen Basisartikel ohne Optionen".into(),
                false => format!(
                    "Eine andere Variante hat bereits die Optionen {}",
                    source_options.iter().map(|o| o.value.as_str()).collect::<Vec<_>>().join(" / ")
                ),
            }));
        }

        let mut codes: HashSet<String> = ArticleRepository::list(pool).await?.into_iter().map(|a| a.code).collect();
        let mut variants = Vec::with_capacity(input.variants.len());
        for (variant, options) in input.variants.into_iter().zip(resolved) {
            for options in [&source_options, &options] {
                if options.is_empty() {
                    continue;
                }
                if options.len() != structure.len() {
                    return Err(AppError::Validation("Jede Variante braucht einen Wert pro Variantengruppe".into()));
                }
                for (option, expected) in options.iter().zip(&structure) {
                    if option.option_group_id != expected.option_group_id {
                        return Err(AppError::Validation(format!(
                            "Wert «{}» gehört nicht zur Variantengruppe «{}»",
                            option.value, expected.option_group_name
                        )));
                    }
                }
            }
            let name = variant_name(base_name, &options);
            if !taken.insert(option_values_key(&options)) {
                return Err(AppError::Validation(match options.is_empty() {
                    true => "Das Produkt hat bereits einen Basisartikel ohne Optionen".into(),
                    false => format!("Die Variante «{name}» gibt es bereits"),
                }));
            }
            if variant.price_cents < 0 {
                return Err(AppError::Validation(format!("Preis von «{name}» darf nicht negativ sein")));
            }
            if variant.stock < 0 {
                return Err(AppError::Validation(format!("Bestand von «{name}» darf nicht negativ sein")));
            }
            // A new base article never has stock.
            let stock = if options.is_empty() { 0 } else { variant.stock };
            let code = loop {
                let candidate = random_code();
                if codes.insert(candidate.clone()) {
                    break candidate;
                }
            };
            let article = NewArticle {
                name,
                product_group_id: source.product_group_id,
                product_subgroup_id: source.product_subgroup_id,
                internal_number: variant
                    .internal_number
                    .map(|n| n.trim().to_string())
                    .filter(|n| !n.is_empty()),
                description: source.description.clone(),
                is_finishing: source.is_finishing,
                price_cents: variant.price_cents,
                stock,
                discontinued: false,
                discount_percent: source.discount_percent,
                // Copied as stored by the repository.
                component_links: Vec::new(),
            };
            variants.push((code, article, variant.option_value_ids));
        }

        let (group_id, ids) = ArticleRepository::create_variants(
            pool,
            &source,
            base_name,
            &input.source_option_value_ids,
            &variants,
            &order,
        )
        .await?;
        Ok(ArticleRepository::list_variant_group(pool, group_id)
            .await?
            .into_iter()
            .filter(|a| ids.contains(&a.id))
            .collect())
    }

    /// What is stored with an order line of the article: for a product's
    /// base article the values picked from those offered, one per option
    /// group of the product, as text ("Grün / M"); for any other none.
    pub async fn ordered_options(
        pool: &SqlitePool,
        article: &Article,
        option_value_ids: &[i64],
    ) -> Result<Option<String>, AppError> {
        let Some(group_id) = article.variant_group_id.filter(|_| article.options.is_empty()) else {
            if !option_value_ids.is_empty() {
                return Err(AppError::Validation(format!("«{}» hat bereits feste Optionen", article.name)));
            }
            return Ok(None);
        };
        if !article.base_orderable {
            return Err(AppError::Validation(format!(
                "«{}» ist ein Basisartikel und nicht bestellbar: eine Variante wählen",
                article.name
            )));
        }
        let members = ArticleRepository::list_variant_group(pool, group_id).await?;
        let structure = product_structure(members.iter());
        // Ordered, it is always one of the product's combinations.
        if structure.is_empty() {
            return Err(AppError::Validation(format!(
                "«{}» hat noch keine Varianten und kann nicht bestellt werden",
                article.name
            )));
        }
        let picked = resolve_options(pool, option_value_ids).await?;
        let mut values = Vec::with_capacity(structure.len());
        for (option_group_id, option_group_name) in &structure {
            let option = picked.iter().find(|o| o.option_group_id == *option_group_id).ok_or_else(|| {
                AppError::Validation(format!("Für «{}» bei «{option_group_name}» einen Wert wählen", article.name))
            })?;
            if !article.base_offered_options.iter().any(|o| o.option_value_id == option.option_value_id) {
                return Err(AppError::Validation(format!(
                    "«{}» wird für «{}» nicht angeboten",
                    option.value, article.name
                )));
            }
            values.push(option.value.trim());
        }
        if let Some(extra) = picked.iter().find(|o| !structure.iter().any(|(id, _)| *id == o.option_group_id)) {
            return Err(AppError::Validation(format!(
                "«{}» hat keine Variantengruppe «{}»",
                article.name, extra.option_group_name
            )));
        }
        Ok((!values.is_empty()).then(|| values.join(" / ")))
    }

    /// The articles shown as buttons at the checkout, in this order.
    pub async fn set_favorites(pool: &SqlitePool, article_ids: Vec<i64>) -> Result<(), AppError> {
        if article_ids.len() > MAX_FAVORITES {
            return Err(AppError::Validation(format!("Es sind höchstens {MAX_FAVORITES} Favoriten möglich")));
        }
        let mut seen = std::collections::HashSet::new();
        let articles = ArticleRepository::list(pool).await?;
        for id in &article_ids {
            if !seen.insert(*id) {
                return Err(AppError::Validation("Ein Artikel ist doppelt bei den Favoriten".into()));
            }
            match articles.iter().find(|article| article.id == *id) {
                Some(article) if article.active => {}
                Some(article) => {
                    return Err(AppError::Validation(format!("«{}» ist nicht mehr aktiv", article.name)));
                }
                None => return Err(AppError::NotFound(format!("Artikel {id} nicht gefunden"))),
            }
        }
        ArticleRepository::set_favorites(pool, &article_ids).await
    }

    pub async fn deactivate(pool: &SqlitePool, id: i64) -> Result<(), AppError> {
        ArticleRepository::deactivate(pool, id).await
    }

    async fn validate(
        pool: &SqlitePool,
        name: &str,
        product_group_id: i64,
        product_subgroup_id: i64,
        price_cents: i64,
        stock: i64,
        discount_percent: f64,
        self_id: Option<i64>,
        component_links: &[NewArticleComponentLink],
    ) -> Result<(), AppError> {
        if name.trim().is_empty() {
            return Err(AppError::Validation("Name darf nicht leer sein".into()));
        }
        if price_cents < 0 {
            return Err(AppError::Validation("Preis darf nicht negativ sein".into()));
        }
        if !(0.0..=100.0).contains(&discount_percent) {
            return Err(AppError::Validation("Rabatt muss zwischen 0 und 100 % liegen".into()));
        }
        if stock < 0 {
            return Err(AppError::Validation("Bestand darf nicht negativ sein".into()));
        }
        if ProductGroupRepository::find_by_id(pool, product_group_id)
            .await?
            .is_none()
        {
            return Err(AppError::Validation("Warengruppe existiert nicht".into()));
        }
        match ProductSubgroupRepository::find_by_id(pool, product_subgroup_id).await? {
            None => return Err(AppError::Validation("Warenuntergruppe existiert nicht".into())),
            Some(subgroup) if subgroup.product_group_id != product_group_id => {
                return Err(AppError::Validation(
                    "Warenuntergruppe gehört nicht zur gewählten Warengruppe".into(),
                ));
            }
            Some(_) => {}
        }
        for link in component_links {
            if let Some(price) = link.price_override_cents {
                if price < 0 {
                    return Err(AppError::Validation(
                        "Veredelungspreis darf nicht negativ sein".into(),
                    ));
                }
            }
            if Some(link.component_article_id) == self_id {
                return Err(AppError::Validation(
                    "Ein Artikel kann nicht sich selbst als Veredelung referenzieren".into(),
                ));
            }
            match ArticleRepository::find_by_id(pool, link.component_article_id).await? {
                None => return Err(AppError::Validation("Referenzierter Artikel existiert nicht".into())),
                Some(component) if !component.is_finishing => {
                    return Err(AppError::Validation(format!(
                        "\"{}\" ist nicht als Veredelung markiert",
                        component.name
                    )));
                }
                Some(_) => {}
            }
        }
        Ok(())
    }

    async fn generate_unique_code(pool: &SqlitePool) -> Result<String, AppError> {
        for _ in 0..5 {
            let candidate = random_code();
            if !ArticleRepository::code_exists(pool, &candidate).await? {
                return Ok(candidate);
            }
        }
        Err(AppError::Validation(
            "Konnte keine eindeutige Artikelnummer generieren".into(),
        ))
    }
}

/// The option values in the given order; each must exist, and an option
/// group can only appear once.
async fn resolve_options(pool: &SqlitePool, option_value_ids: &[i64]) -> Result<Vec<ArticleOption>, AppError> {
    let by_id = ArticleRepository::option_values_by_id(pool, option_value_ids).await?;
    let mut groups = HashSet::new();
    let mut options = Vec::with_capacity(option_value_ids.len());
    for id in option_value_ids {
        let option = by_id
            .get(id)
            .cloned()
            .ok_or_else(|| AppError::Validation(format!("Wert {id} einer Variantengruppe existiert nicht")))?;
        if !groups.insert(option.option_group_id) {
            return Err(AppError::Validation(format!(
                "Variantengruppe «{}» kommt mehrfach vor",
                option.option_group_name
            )));
        }
        options.push(option);
    }
    Ok(options)
}

/// The first variant with the option groups most of the product's variants
/// have: one that doesn't fit (a mistake) doesn't define the product.
fn structure_variant<'a>(members: impl Iterator<Item = &'a Article>) -> Option<&'a Article> {
    let variants: Vec<&Article> = members.filter(|a| !a.options.is_empty()).collect();
    let signature = |article: &Article| {
        let mut ids: Vec<i64> = article.options.iter().map(|o| o.option_group_id).collect();
        ids.sort_unstable();
        ids
    };
    let count = |article: &Article| variants.iter().filter(|other| signature(other) == signature(article)).count();
    let most = variants.iter().map(|a| count(a)).max()?;
    variants.iter().copied().find(|a| count(a) == most)
}

/// A product's option groups (id and name) in its order, from its variants.
fn product_structure<'a>(members: impl Iterator<Item = &'a Article>) -> Vec<(i64, String)> {
    structure_variant(members)
        .map(|a| a.options.iter().map(|o| (o.option_group_id, o.option_group_name.clone())).collect())
        .unwrap_or_default()
}

/// Checks the option groups a base article gives its product: all it has,
/// each once, and new ones with a value of their own (of an active group).
async fn plan_restructure(
    pool: &SqlitePool,
    structure: &[(i64, String)],
    groups: &[ProductOptionGroup],
) -> Result<ProductRestructure, AppError> {
    if structure.is_empty() {
        return Err(AppError::Validation(
            "Das Produkt hat noch keine Varianten: diese zuerst unter «Varianten» anlegen".into(),
        ));
    }
    let value_ids: Vec<i64> = groups.iter().filter_map(|g| g.value_id).collect();
    let values = ArticleRepository::option_values_by_id(pool, &value_ids).await?;
    let mut restructure = ProductRestructure::default();
    for group in groups {
        if restructure.group_order.contains(&group.option_group_id) {
            return Err(AppError::Validation("Eine Variantengruppe kommt mehrfach vor".into()));
        }
        restructure.group_order.push(group.option_group_id);
        if structure.iter().any(|(id, _)| *id == group.option_group_id) {
            continue;
        }
        let value = group
            .value_id
            .and_then(|id| values.get(&id))
            .filter(|v| v.option_group_id == group.option_group_id)
            .ok_or_else(|| {
                AppError::Validation("Bei einer neuen Variantengruppe den Wert für die bestehenden Varianten wählen".into())
            })?;
        let active: bool = sqlx::query_scalar("SELECT active FROM option_group WHERE id = ?")
            .bind(group.option_group_id)
            .fetch_one(pool)
            .await?;
        if !active {
            return Err(AppError::Validation(format!(
                "Variantengruppe «{}» ist deaktiviert",
                value.option_group_name
            )));
        }
        restructure.new_option_value_ids.push(value.option_value_id);
    }
    if let Some((_, name)) = structure.iter().find(|(id, _)| !restructure.group_order.contains(id)) {
        return Err(AppError::Validation(format!(
            "Variantengruppe «{name}» kann nicht entfernt werden: alle Varianten haben einen Wert davon"
        )));
    }
    Ok(restructure)
}

/// The base article can only be offered in values of the product's option
/// groups; orderable, it needs at least one in each of them.
async fn validate_base_offer(
    pool: &SqlitePool,
    structure: &[(i64, String)],
    orderable: bool,
    offered_value_ids: &[i64],
) -> Result<(), AppError> {
    let by_id = ArticleRepository::option_values_by_id(pool, offered_value_ids).await?;
    for id in offered_value_ids {
        let option = by_id
            .get(id)
            .ok_or_else(|| AppError::Validation(format!("Wert {id} einer Variantengruppe existiert nicht")))?;
        if !structure.iter().any(|(group_id, _)| *group_id == option.option_group_id) {
            return Err(AppError::Validation(format!(
                "«{}» gehört zu keiner Variantengruppe des Produkts",
                option.value
            )));
        }
    }
    if orderable {
        for (group_id, group_name) in structure {
            if !by_id.values().any(|o| o.option_group_id == *group_id) {
                return Err(AppError::Validation(format!(
                    "Bestellbar: bei «{group_name}» mindestens einen Wert anbieten"
                )));
            }
        }
    }
    Ok(())
}

/// Why an article can't have the options another article of its product has.
fn twin_message(twin: &Article) -> String {
    if twin.options.is_empty() {
        format!("{} ({}) ist bereits der Basisartikel ohne Optionen", twin.name, twin.code)
    } else {
        format!("Die Variante {} ({}) hat bereits dieselben Optionen", twin.name, twin.code)
    }
}

/// Identifies a variant within its group: its values, whatever their order,
/// since the order is the same for all variants of a product.
fn option_values_key(options: &[ArticleOption]) -> String {
    let mut ids: Vec<i64> = options.iter().map(|o| o.option_value_id).collect();
    ids.sort_unstable();
    ids.iter().map(|id| id.to_string()).collect::<Vec<_>>().join(",")
}

/// A random 6-character article number, e.g. "K7Q2XM" (~730 million
/// possibilities, plenty for a small shop). Leaves out characters that are
/// easily confused when typed by hand (0/O, 1/I) and Y/Z, which a scanner
/// emulating a US keyboard swaps on a Swiss keyboard layout.
pub fn random_code() -> String {
    const ALPHABET: &[u8] = b"23456789ABCDEFGHJKLMNPQRSTUVWX";
    const CODE_LENGTH: usize = 6;
    // Largest multiple of the alphabet size up to 256: bytes at or above it
    // are skipped so `byte % len` stays uniform.
    let limit = 256 / ALPHABET.len() * ALPHABET.len();
    let mut code = String::with_capacity(CODE_LENGTH);
    while code.len() < CODE_LENGTH {
        for byte in Uuid::new_v4().as_bytes() {
            if (*byte as usize) < limit && code.len() < CODE_LENGTH {
                code.push(ALPHABET[*byte as usize % ALPHABET.len()] as char);
            }
        }
    }
    code
}

#[cfg(test)]
mod tests {
    use sqlx::sqlite::SqlitePoolOptions;

    use super::*;
    use crate::features::article::model::{NewArticleVariant, VariantState};
    use crate::features::option_group::model::{OptionValueInput, UpdateOptionGroup};
    use crate::features::option_group::service::OptionGroupService;

    // Option values of the seed: Farbe and Grösse.
    const ROT: i64 = 1;
    const BLAU: i64 = 2;
    const GRUEN: i64 = 3;
    const M: i64 = 4;
    const L: i64 = 5;

    fn variant(option_value_ids: &[i64], internal_number: Option<&str>, price_cents: i64) -> NewArticleVariant {
        NewArticleVariant {
            option_value_ids: option_value_ids.to_vec(),
            internal_number: internal_number.map(Into::into),
            price_cents,
            stock: 2,
        }
    }

    /// A shirt (id 1) with a print (id 2) attached at its own price.
    fn with_pool(test: impl AsyncFnOnce(&SqlitePool)) {
        tokio::runtime::Runtime::new().unwrap().block_on(async {
            let pool = SqlitePoolOptions::new().max_connections(1).connect("sqlite::memory:").await.unwrap();
            sqlx::migrate!("./migrations").run(&pool).await.unwrap();
            sqlx::raw_sql(
                "INSERT INTO product_group (id, name) VALUES (1, 'Shirts');
                 INSERT INTO product_subgroup (id, name, product_group_id) VALUES (5, 'Kinder', 1);
                 INSERT INTO article (id, code, name, product_group_id, product_subgroup_id, internal_number, description, price_cents, stock, is_finishing)
                     VALUES (1, 'K7Q2XM', 'Shirt rot', 1, 5, 'M-1', 'Baumwolle', 2500, 3, 0),
                            (2, 'D4R8CK', 'Druck', 1, 5, NULL, NULL, 500, 9, 1);
                 INSERT INTO article_component (article_id, component_article_id, price_override_cents) VALUES (1, 2, 400);
                 INSERT INTO option_group (id, name) VALUES (1, 'Farbe'), (2, 'Grösse');
                 INSERT INTO option_value (id, option_group_id, value, position)
                     VALUES (1, 1, 'Rot', 0), (2, 1, 'Blau', 1), (3, 1, 'Grün', 2), (4, 2, 'M', 0), (5, 2, 'L', 1);",
            )
            .execute(&pool)
            .await
            .unwrap();
            test(&pool).await;
        });
    }

    fn update_of(article: &Article, name: &str, option_value_ids: Vec<i64>) -> UpdateArticle {
        UpdateArticle {
            id: article.id,
            name: name.into(),
            product_group_id: article.product_group_id,
            product_subgroup_id: article.product_subgroup_id,
            internal_number: article.internal_number.clone(),
            description: article.description.clone(),
            is_finishing: article.is_finishing,
            price_cents: article.price_cents,
            stock: article.stock,
            active: article.active,
            discontinued: article.discontinued,
            discount_percent: article.discount_percent,
            component_links: Vec::new(),
            option_value_ids,
            leave_variant_group: false,
            base_orderable: false,
            base_offered_value_ids: Vec::new(),
            variant_states: Vec::new(),
            product_option_groups: Vec::new(),
        }
    }

    fn more_variants(variants: Vec<NewArticleVariant>) -> NewArticleVariants {
        NewArticleVariants {
            source_article_id: 1,
            base_name: "Shirt".into(),
            source_option_value_ids: vec![ROT, M],
            variants,
        }
    }

    async fn shirt_in_three_colours(pool: &SqlitePool) -> Vec<Article> {
        ArticleService::create_variants(
            pool,
            more_variants(vec![variant(&[BLAU, M], Some("M-1"), 2500), variant(&[GRUEN, L], Some("M-2"), 2700)]),
        )
        .await
        .unwrap()
    }

    async fn names(pool: &SqlitePool) -> Vec<String> {
        ArticleRepository::list(pool).await.unwrap().into_iter().map(|a| a.name).collect()
    }

    #[test]
    fn favorites_keep_their_order_and_are_limited() {
        with_pool(async |pool| {
            ArticleService::set_favorites(pool, vec![2, 1]).await.unwrap();
            let places = |articles: Vec<Article>| {
                let mut places: Vec<(i64, i64)> =
                    articles.into_iter().filter_map(|a| a.favorite_position.map(|p| (p, a.id))).collect();
                places.sort();
                places
            };
            assert_eq!(places(ArticleRepository::list(pool).await.unwrap()), vec![(0, 2), (1, 1)]);

            // Replaced as a whole, not added to.
            ArticleService::set_favorites(pool, vec![1]).await.unwrap();
            assert_eq!(places(ArticleRepository::list(pool).await.unwrap()), vec![(0, 1)]);

            assert!(ArticleService::set_favorites(pool, vec![1, 1]).await.is_err());
            assert!(ArticleService::set_favorites(pool, vec![99]).await.is_err());
            assert!(ArticleService::set_favorites(pool, (1..=9).collect()).await.is_err());

            // An article taken off the list loses its place.
            ArticleService::deactivate(pool, 1).await.unwrap();
            assert!(places(ArticleRepository::list(pool).await.unwrap()).is_empty());
            assert!(ArticleService::set_favorites(pool, vec![1]).await.is_err());
        });
    }

    #[test]
    fn variant_name_appends_the_option_values() {
        let option = |value: &str| ArticleOption {
            option_group_id: 1,
            option_group_name: "Farbe".into(),
            option_value_id: 1,
            value: value.into(),
        };
        assert_eq!(variant_name(" Shirt ", &[option("Rot"), option(" M ")]), "Shirt - Rot / M");
        assert_eq!(variant_name("Shirt", &[]), "Shirt");
    }

    #[test]
    fn variants_are_copies_of_the_source_with_their_own_number_options_and_price() {
        with_pool(async |pool| {
            let created = shirt_in_three_colours(pool).await;
            assert_eq!(created.len(), 2);

            let source = ArticleRepository::find_by_id(pool, 1).await.unwrap().unwrap();
            assert_eq!(source.name, "Shirt - Rot / M");
            assert_eq!(source.variant_base_name.as_deref(), Some("Shirt"));
            let source_options: Vec<(&str, &str)> =
                source.options.iter().map(|o| (o.option_group_name.as_str(), o.value.as_str())).collect();
            assert_eq!(source_options, vec![("Farbe", "Rot"), ("Grösse", "M")]);
            let group_id = source.variant_group_id.expect("source joins the group");

            let green = created.iter().find(|a| a.name == "Shirt - Grün / L").unwrap();
            assert_eq!(green.variant_group_id, Some(group_id));
            assert_ne!(green.code, source.code);
            assert_eq!(green.code.len(), 6);
            assert_eq!((green.price_cents, green.stock), (2700, 2));
            assert_eq!(green.internal_number.as_deref(), Some("M-2"));
            assert_eq!((green.product_group_id, green.product_subgroup_id), (1, 5));
            assert_eq!(green.description.as_deref(), Some("Baumwolle"));
            assert_eq!(green.components.len(), 1, "the finishing was not copied");
            assert_eq!(green.components[0].price_cents, 400);

            let group = ArticleRepository::list_variant_group(pool, group_id).await.unwrap();
            assert_eq!(group.len(), 3);
        });
    }

    #[test]
    fn a_combination_exists_only_once_per_group_and_values_fit_their_group() {
        with_pool(async |pool| {
            shirt_in_three_colours(pool).await;
            let again = |ids: &[i64]| more_variants(vec![variant(ids, None, 2500)]);
            assert!(ArticleService::create_variants(pool, again(&[BLAU, M])).await.is_err());
            assert!(ArticleService::create_variants(pool, again(&[ROT, M])).await.is_err());
            assert!(ArticleService::create_variants(pool, again(&[M, ROT])).await.is_err(), "groups swapped");
            assert!(ArticleService::create_variants(pool, again(&[ROT])).await.is_err());
            assert!(ArticleService::create_variants(pool, again(&[ROT, 99])).await.is_err());
            assert_eq!(ArticleService::create_variants(pool, again(&[ROT, L])).await.unwrap().len(), 1);

            let blue = ArticleRepository::list(pool).await.unwrap().into_iter().find(|a| a.name == "Shirt - Blau / M").unwrap();
            assert!(ArticleService::update(pool, update_of(&blue, "Shirt", vec![ROT, M])).await.is_err());
            assert!(ArticleService::update(pool, update_of(&blue, "Shirt", vec![BLAU, ROT])).await.is_err());
            // The same values in another order are the same variant.
            assert!(ArticleService::update(pool, update_of(&blue, "Shirt", vec![M, ROT])).await.is_err());
        });
    }

    #[test]
    fn a_variant_keeps_the_option_groups_of_its_product() {
        with_pool(async |pool| {
            let created = shirt_in_three_colours(pool).await;
            let blue = created.iter().find(|a| a.name == "Shirt - Blau / M").unwrap();
            let err = ArticleService::update(pool, update_of(blue, "Shirt", vec![BLAU])).await.unwrap_err();
            assert!(err.to_string().contains("Farbe, Grösse"), "{err}");
            assert!(ArticleService::update(pool, update_of(blue, "Shirt", vec![M, BLAU])).await.is_ok(), "only the order");
        });
    }

    #[test]
    fn the_base_article_sets_the_option_groups_of_all_variants() {
        with_pool(async |pool| {
            sqlx::raw_sql(
                "INSERT INTO option_group (id, name) VALUES (3, 'Ärmel'), (4, 'Alt');
                 UPDATE option_group SET active = 0 WHERE id = 4;
                 INSERT INTO option_value (id, option_group_id, value, position) VALUES (6, 3, 'Kurz', 0), (7, 4, 'X', 0);",
            )
            .execute(pool)
            .await
            .unwrap();
            let from_base = NewArticleVariants {
                source_article_id: 1,
                base_name: "Shirt".into(),
                source_option_value_ids: Vec::new(),
                variants: vec![variant(&[ROT, M], None, 2500), variant(&[BLAU, L], None, 2500)],
            };
            let created = ArticleService::create_variants(pool, from_base).await.unwrap();
            let base = ArticleRepository::find_by_id(pool, 1).await.unwrap().unwrap();

            // A variant can't become another existing one, nor the base article.
            let red = created.iter().find(|a| a.name == "Shirt - Rot / M").unwrap();
            let err = ArticleService::update(pool, update_of(red, "Shirt", vec![BLAU, L])).await.unwrap_err();
            assert!(err.to_string().contains("Shirt - Blau / L"), "{err}");

            // A variant only changes its values; the order stays the product's.
            let red = ArticleService::update(pool, update_of(red, "Shirt", vec![L, GRUEN])).await.unwrap();
            assert_eq!(red.name, "Shirt - Grün / L");

            let groups = |entries: &[(i64, Option<i64>)]| UpdateArticle {
                product_option_groups: entries
                    .iter()
                    .map(|(option_group_id, value_id)| ProductOptionGroup { option_group_id: *option_group_id, value_id: *value_id })
                    .collect(),
                ..update_of(&base, "Shirt", Vec::new())
            };
            assert!(ArticleService::update(pool, groups(&[(2, None)])).await.is_err(), "Farbe can't go");
            assert!(ArticleService::update(pool, groups(&[(2, None), (1, None), (3, None)])).await.is_err(), "no value");
            assert!(ArticleService::update(pool, groups(&[(2, None), (1, None), (4, Some(7))])).await.is_err(), "inactive");
            assert!(ArticleService::update(pool, groups(&[(2, None), (1, None), (3, Some(ROT))])).await.is_err());

            // Every variant gets the new group's value, in the new order; none is added.
            ArticleService::update(pool, groups(&[(2, None), (1, None), (3, Some(6))])).await.unwrap();
            let names = names(pool).await;
            assert!(names.contains(&"Shirt - L / Grün / Kurz".to_string()), "{names:?}");
            assert!(names.contains(&"Shirt - L / Blau / Kurz".to_string()), "{names:?}");
            assert_eq!(names.len(), 4, "{names:?}");

            // New variants follow the product's order.
            let more = NewArticleVariants {
                source_article_id: 1,
                base_name: "Shirt".into(),
                source_option_value_ids: Vec::new(),
                variants: vec![variant(&[M, ROT, 6], None, 2500)],
            };
            assert_eq!(ArticleService::create_variants(pool, more).await.unwrap()[0].name, "Shirt - M / Rot / Kurz");
        });
    }

    #[test]
    fn renaming_one_variant_renames_the_whole_group_and_it_can_leave() {
        with_pool(async |pool| {
            let created = shirt_in_three_colours(pool).await;
            let blue = created.iter().find(|a| a.name == "Shirt - Blau / M").unwrap();

            let renamed = update_of(blue, " Polo ", vec![BLAU, M]);
            assert_eq!(ArticleService::update(pool, renamed).await.unwrap().name, "Polo - Blau / M");
            let names = names(pool).await;
            assert!(names.contains(&"Polo - Rot / M".to_string()), "{names:?}");
            assert!(names.contains(&"Polo - Grün / L".to_string()), "{names:?}");

            let blue = ArticleRepository::find_by_id(pool, blue.id).await.unwrap().unwrap();
            let leave = UpdateArticle { leave_variant_group: true, ..update_of(&blue, "Polo blau", vec![BLAU, M]) };
            let alone = ArticleService::update(pool, leave).await.unwrap();
            assert_eq!(alone.name, "Polo blau");
            assert_eq!((alone.variant_group_id, alone.options.len()), (None, 0));
        });
    }

    #[test]
    fn the_source_stays_the_base_article_without_options() {
        with_pool(async |pool| {
            let from_base = NewArticleVariants {
                source_article_id: 1,
                base_name: "Shirt".into(),
                source_option_value_ids: Vec::new(),
                variants: vec![variant(&[ROT, M], None, 2500), variant(&[BLAU, M], None, 2600)],
            };
            let created = ArticleService::create_variants(pool, from_base).await.unwrap();
            assert_eq!(created.len(), 2);
            let base = ArticleRepository::find_by_id(pool, 1).await.unwrap().unwrap();
            assert_eq!((base.name.as_str(), base.options.len()), ("Shirt", 0));
            assert_eq!(base.stock, 0, "a base article has no stock");
            assert_eq!(base.variant_origin_code.as_deref(), Some("K7Q2XM"));
            assert!(created.iter().all(|a| a.variant_origin_code.as_deref() == Some("K7Q2XM")));

            // More variants from the base follow the product's option groups.
            let more = |ids: &[i64]| NewArticleVariants {
                source_article_id: 1,
                base_name: "Shirt".into(),
                source_option_value_ids: Vec::new(),
                variants: vec![variant(ids, None, 2500)],
            };
            assert!(ArticleService::create_variants(pool, more(&[M, GRUEN])).await.is_err(), "other order");
            assert!(ArticleService::create_variants(pool, more(&[GRUEN])).await.is_err());
            assert!(ArticleService::create_variants(pool, more(&[])).await.is_err(), "a second base article");
            assert_eq!(ArticleService::create_variants(pool, more(&[GRUEN, L])).await.unwrap()[0].name, "Shirt - Grün / L");

            // Renaming the base article renames the product; there is one only.
            let renamed = UpdateArticle { stock: 5, ..update_of(&base, "Polo", Vec::new()) };
            let renamed = ArticleService::update(pool, renamed).await.unwrap();
            assert_eq!((renamed.name.as_str(), renamed.stock), ("Polo", 0));
            assert_eq!(renamed.variant_group_id, base.variant_group_id);
            assert!(names(pool).await.contains(&"Polo - Blau / M".to_string()));
            let red = created.iter().find(|a| a.name == "Shirt - Rot / M").unwrap();
            assert!(ArticleService::update(pool, update_of(red, "Polo", Vec::new())).await.is_err());

            // Not orderable unless marked; then in values of every option group.
            assert!(!renamed.base_orderable);
            let offer = |orderable: bool, ids: &[i64]| UpdateArticle {
                base_orderable: orderable,
                base_offered_value_ids: ids.to_vec(),
                ..update_of(&renamed, "Polo", Vec::new())
            };
            assert!(ArticleService::update(pool, offer(true, &[GRUEN])).await.is_err(), "no size offered");
            let offered = ArticleService::update(pool, offer(true, &[GRUEN, L, M])).await.unwrap();
            assert!(offered.base_orderable);
            let values: Vec<i64> = offered.base_offered_options.iter().map(|o| o.option_value_id).collect();
            assert_eq!(values, vec![GRUEN, M, L]);
            assert_eq!(ArticleService::ordered_options(pool, &offered, &[L, GRUEN]).await.unwrap().as_deref(), Some("Grün / L"));
            assert!(ArticleService::ordered_options(pool, &offered, &[ROT, L]).await.is_err());
            let red = ArticleRepository::find_by_id(pool, red.id).await.unwrap().unwrap();
            assert!(ArticleService::ordered_options(pool, &red, &[]).await.unwrap().is_none());
            // Offered values may be kept while not orderable.
            let paused = ArticleService::update(pool, offer(false, &[GRUEN])).await.unwrap();
            assert_eq!((paused.base_orderable, paused.base_offered_options.len()), (false, 1));

            // The base article stays in its product and without options.
            let leave = UpdateArticle { leave_variant_group: true, ..update_of(&paused, "Polo", Vec::new()) };
            assert!(ArticleService::update(pool, leave).await.is_err());
            assert!(ArticleService::update(pool, update_of(&paused, "Polo", vec![GRUEN, M])).await.is_err());

            // It takes variants off; they stay for the history.
            let take_off = |active: bool| UpdateArticle {
                variant_states: vec![VariantState { article_id: red.id, active }],
                ..update_of(&paused, "Polo", Vec::new())
            };
            ArticleService::update(pool, take_off(false)).await.unwrap();
            assert!(!ArticleRepository::find_by_id(pool, red.id).await.unwrap().unwrap().active);
            ArticleService::update(pool, take_off(true)).await.unwrap();
            assert!(ArticleRepository::find_by_id(pool, red.id).await.unwrap().unwrap().active);
            let not_from_a_variant = UpdateArticle {
                variant_states: vec![VariantState { article_id: paused.id, active: false }],
                ..update_of(&red, "Polo", vec![ROT, M])
            };
            assert!(ArticleService::update(pool, not_from_a_variant).await.is_err());
        });
    }

    #[test]
    fn a_product_without_base_article_can_get_one() {
        with_pool(async |pool| {
            shirt_in_three_colours(pool).await;
            let with_base = NewArticleVariants {
                source_article_id: 1,
                base_name: "Shirt".into(),
                source_option_value_ids: vec![ROT, M],
                variants: vec![variant(&[], Some("M"), 2400)],
            };
            let base = ArticleService::create_variants(pool, with_base).await.unwrap().remove(0);
            assert_eq!((base.name.as_str(), base.options.len(), base.price_cents), ("Shirt", 0, 2400));
            assert_eq!(base.variant_origin_code.as_deref(), Some(base.code.as_str()));
            let source = ArticleRepository::find_by_id(pool, 1).await.unwrap().unwrap();
            assert_eq!(source.name, "Shirt - Rot / M");
            assert_eq!(source.variant_origin_code, Some(base.code.clone()));

            // Renaming a variant renames the base article too.
            ArticleService::update(pool, update_of(&source, "Polo", vec![ROT, M])).await.unwrap();
            assert_eq!(ArticleRepository::find_by_id(pool, base.id).await.unwrap().unwrap().name, "Polo");
        });
    }

    #[test]
    fn renaming_an_option_value_renames_its_variants_and_used_values_stay() {
        with_pool(async |pool| {
            shirt_in_three_colours(pool).await;
            let value = |id: Option<i64>, value: &str| OptionValueInput { id, value: value.into() };
            let colours = |values: Vec<OptionValueInput>| UpdateOptionGroup {
                id: 1,
                name: "Farbe".into(),
                active: true,
                values,
            };

            // Blau is used by a variant.
            let without_blue = colours(vec![value(Some(ROT), "Rot"), value(Some(GRUEN), "Grün")]);
            assert!(OptionGroupService::update(pool, without_blue).await.is_err());
            let duplicate = colours(vec![value(Some(ROT), "Rot"), value(Some(BLAU), "Blau"), value(None, "rot")]);
            assert!(OptionGroupService::update(pool, duplicate).await.is_err());

            // Swapping two spellings in one go must not trip over the unique value.
            let renamed = colours(vec![
                value(None, "Gelb"),
                value(Some(ROT), "Blau"),
                value(Some(BLAU), "Rot"),
                value(Some(GRUEN), "Grün"),
            ]);
            let group = OptionGroupService::update(pool, renamed).await.unwrap();
            let values: Vec<&str> = group.values.iter().map(|v| v.value.as_str()).collect();
            assert_eq!(values, vec!["Gelb", "Blau", "Rot", "Grün"]);
            let names = names(pool).await;
            assert!(names.contains(&"Shirt - Blau / M".to_string()) && names.contains(&"Shirt - Rot / M".to_string()));
            assert_eq!(ArticleRepository::find_by_id(pool, 1).await.unwrap().unwrap().name, "Shirt - Blau / M");
        });
    }

    #[test]
    fn random_code_is_six_unambiguous_characters() {
        for _ in 0..1000 {
            let code = random_code();
            assert_eq!(code.len(), 6);
            assert!(code.chars().all(|c| !"01OIYZ".contains(c) && (c.is_ascii_digit() || c.is_ascii_uppercase())));
        }
    }
}

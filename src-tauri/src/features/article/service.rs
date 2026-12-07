use std::collections::HashSet;

use sqlx::SqlitePool;
use uuid::Uuid;

use crate::error::AppError;
use crate::features::product_subgroup::repository::ProductSubgroupRepository;
use crate::features::product_group::repository::ProductGroupRepository;

use super::model::{
    variant_name, Article, ArticleOption, NewArticle, NewArticleComponentLink, NewArticleVariants, UpdateArticle,
};
use super::repository::ArticleRepository;

/// Business rules for articles: validation, generating a unique scan
/// code, and making sure the referenced product group / subgroup /
/// component articles exist and fit together (components must be marked
/// as finishings).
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
        if input.option_value_ids.is_empty() {
            return ArticleRepository::update(pool, &input, None).await;
        }

        let options = resolve_options(pool, &input.option_value_ids).await?;
        let base_name = input.name.trim().to_string();
        let current = ArticleRepository::find_by_id(pool, input.id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Artikel {} nicht gefunden", input.id)))?;
        if let Some(group_id) = current.variant_group_id {
            let others = ArticleRepository::list_variant_group(pool, group_id).await?;
            let key = option_values_key(&options);
            if let Some(twin) = others.iter().find(|a| a.id != input.id && option_values_key(&a.options) == key) {
                return Err(AppError::Validation(format!(
                    "Die Variante {} ({}) hat bereits dieselben Optionen",
                    twin.name, twin.code
                )));
            }
        }
        input.name = variant_name(&base_name, &options);
        ArticleRepository::update(pool, &input, Some(&base_name)).await
    }

    /// Creates further variants of an article; returns the new articles.
    pub async fn create_variants(pool: &SqlitePool, input: NewArticleVariants) -> Result<Vec<Article>, AppError> {
        let source = ArticleRepository::find_by_id(pool, input.source_article_id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Artikel {} nicht gefunden", input.source_article_id)))?;
        let base_name = input.base_name.trim();
        if base_name.is_empty() {
            return Err(AppError::Validation("Name darf nicht leer sein".into()));
        }
        if input.source_option_value_ids.is_empty() {
            return Err(AppError::Validation(
                "Varianten brauchen mindestens eine Variantengruppe, z.B. Farbe".into(),
            ));
        }
        let source_options = resolve_options(pool, &input.source_option_value_ids).await?;
        if input.variants.is_empty() {
            return Err(AppError::Validation("Keine Varianten zum Anlegen".into()));
        }

        // Every variant of the group, the new ones included, needs its own
        // combination of values, otherwise their names would be the same.
        let mut taken: HashSet<String> = HashSet::new();
        if let Some(group_id) = source.variant_group_id {
            for sibling in ArticleRepository::list_variant_group(pool, group_id).await? {
                if sibling.id != source.id {
                    taken.insert(option_values_key(&sibling.options));
                }
            }
        }
        if !taken.insert(option_values_key(&source_options)) {
            return Err(AppError::Validation(format!(
                "Eine andere Variante hat bereits die Optionen {}",
                source_options.iter().map(|o| o.value.as_str()).collect::<Vec<_>>().join(" / ")
            )));
        }

        let mut codes: HashSet<String> = ArticleRepository::list(pool).await?.into_iter().map(|a| a.code).collect();
        let mut variants = Vec::with_capacity(input.variants.len());
        for variant in input.variants {
            if variant.option_value_ids.len() != source_options.len() {
                return Err(AppError::Validation("Jede Variante braucht einen Wert pro Variantengruppe".into()));
            }
            let options = resolve_options(pool, &variant.option_value_ids).await?;
            for (option, source_option) in options.iter().zip(&source_options) {
                if option.option_group_id != source_option.option_group_id {
                    return Err(AppError::Validation(format!(
                        "Wert «{}» gehört nicht zur Variantengruppe «{}»",
                        option.value, source_option.option_group_name
                    )));
                }
            }
            let name = variant_name(base_name, &options);
            if !taken.insert(option_values_key(&options)) {
                return Err(AppError::Validation(format!("Die Variante «{name}» gibt es bereits")));
            }
            if variant.price_cents < 0 {
                return Err(AppError::Validation(format!("Preis von «{name}» darf nicht negativ sein")));
            }
            if variant.stock < 0 {
                return Err(AppError::Validation(format!("Bestand von «{name}» darf nicht negativ sein")));
            }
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
                stock: variant.stock,
                discontinued: false,
                discount_percent: source.discount_percent,
                // Copied as stored by the repository.
                component_links: Vec::new(),
            };
            variants.push((code, article, variant.option_value_ids));
        }

        let (group_id, ids) =
            ArticleRepository::create_variants(pool, &source, base_name, &input.source_option_value_ids, &variants)
                .await?;
        Ok(ArticleRepository::list_variant_group(pool, group_id)
            .await?
            .into_iter()
            .filter(|a| ids.contains(&a.id))
            .collect())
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
    use crate::features::article::model::NewArticleVariant;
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
    fn the_order_of_the_options_applies_to_all_variants() {
        with_pool(async |pool| {
            let created = shirt_in_three_colours(pool).await;
            let blue = created.iter().find(|a| a.name == "Shirt - Blau / M").unwrap();

            let reordered = ArticleService::update(pool, update_of(blue, "Shirt", vec![M, BLAU])).await.unwrap();
            assert_eq!(reordered.name, "Shirt - M / Blau");
            let names = names(pool).await;
            assert!(names.contains(&"Shirt - M / Rot".to_string()), "{names:?}");
            assert!(names.contains(&"Shirt - L / Grün".to_string()), "{names:?}");
            let source = ArticleRepository::find_by_id(pool, 1).await.unwrap().unwrap();
            assert_eq!(source.options.iter().map(|o| o.option_value_id).collect::<Vec<_>>(), vec![M, ROT]);

            // New variants follow the product's order, also when made from it.
            let more = NewArticleVariants {
                source_article_id: 1,
                base_name: "Shirt".into(),
                source_option_value_ids: vec![M, ROT],
                variants: vec![variant(&[L, BLAU], None, 2500)],
            };
            assert_eq!(ArticleService::create_variants(pool, more).await.unwrap()[0].name, "Shirt - L / Blau");
        });
    }

    #[test]
    fn renaming_one_variant_renames_the_whole_group_and_without_options_it_leaves() {
        with_pool(async |pool| {
            let created = shirt_in_three_colours(pool).await;
            let blue = created.iter().find(|a| a.name == "Shirt - Blau / M").unwrap();

            let renamed = update_of(blue, " Polo ", vec![BLAU, M]);
            assert_eq!(ArticleService::update(pool, renamed).await.unwrap().name, "Polo - Blau / M");
            let names = names(pool).await;
            assert!(names.contains(&"Polo - Rot / M".to_string()), "{names:?}");
            assert!(names.contains(&"Polo - Grün / L".to_string()), "{names:?}");

            let blue = ArticleRepository::find_by_id(pool, blue.id).await.unwrap().unwrap();
            let alone = ArticleService::update(pool, update_of(&blue, "Polo blau", Vec::new())).await.unwrap();
            assert_eq!(alone.name, "Polo blau");
            assert_eq!((alone.variant_group_id, alone.options.len()), (None, 0));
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

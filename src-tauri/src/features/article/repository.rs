use std::collections::HashMap;

use sqlx::{FromRow, SqlitePool};

use crate::error::AppError;
use crate::money;

use super::model::{
    variant_name, Article, ArticleComponentDetail, ArticleOption, NewArticle, NewArticleComponentLink,
    ProductRestructure, UpdateArticle, VariantAssignment, VariantTarget,
};

#[derive(FromRow)]
struct ArticleRow {
    id: i64,
    code: String,
    name: String,
    product_group_id: i64,
    product_subgroup_id: i64,
    internal_number: Option<String>,
    description: Option<String>,
    is_finishing: bool,
    price_cents: i64,
    stock: i64,
    active: bool,
    discontinued: bool,
    favorite_position: Option<i64>,
    discount_percent: f64,
    created_at: String,
    updated_at: String,
    variant_group_id: Option<i64>,
    variant_base_name: Option<String>,
    variant_origin_code: Option<String>,
    base_orderable: bool,
}

#[derive(FromRow)]
struct ArticleOptionRow {
    article_id: i64,
    #[sqlx(flatten)]
    option: ArticleOption,
}

const OPTION_ROWS: &str = "SELECT article_option_value.article_id as article_id,
            option_group.id as option_group_id, option_group.name as option_group_name,
            option_value.id as option_value_id, option_value.value as value
     FROM article_option_value
     JOIN option_value ON option_value.id = article_option_value.option_value_id
     JOIN option_group ON option_group.id = option_value.option_group_id";

fn group_options(rows: Vec<ArticleOptionRow>) -> HashMap<i64, Vec<ArticleOption>> {
    let mut grouped: HashMap<i64, Vec<ArticleOption>> = HashMap::new();
    for row in rows {
        grouped.entry(row.article_id).or_default().push(row.option);
    }
    grouped
}

#[derive(FromRow)]
struct ArticleComponentRow {
    article_id: i64,
    component_article_id: i64,
    code: String,
    name: String,
    internal_number: Option<String>,
    price_cents: i64,
}

impl ArticleRow {
    fn into_domain(
        self,
        components: Vec<ArticleComponentDetail>,
        options: Vec<ArticleOption>,
        base_offered_options: Vec<ArticleOption>,
    ) -> Article {
        let components_total: i64 = components.iter().map(|c| c.price_cents).sum();
        let total_price_cents = self.price_cents + components_total;
        Article {
            id: self.id,
            code: self.code,
            name: self.name,
            product_group_id: self.product_group_id,
            product_subgroup_id: self.product_subgroup_id,
            internal_number: self.internal_number,
            description: self.description,
            is_finishing: self.is_finishing,
            price_cents: self.price_cents,
            stock: self.stock,
            active: self.active,
            discontinued: self.discontinued,
            favorite_position: self.favorite_position,
            created_at: self.created_at,
            updated_at: self.updated_at,
            total_price_cents,
            discount_percent: self.discount_percent,
            sale_price_cents: money::apply_percent_discount(total_price_cents, self.discount_percent),
            components,
            variant_group_id: self.variant_group_id,
            variant_base_name: self.variant_base_name,
            variant_origin_code: self.variant_origin_code,
            options,
            base_orderable: self.base_orderable,
            base_offered_options,
        }
    }
}

const SELECT_FROM: &str = "SELECT article.id, article.code, article.name, article.product_group_id, article.product_subgroup_id,
            article.internal_number, article.description, article.is_finishing, article.price_cents, article.stock,
            article.active, article.discontinued, article.favorite_position, article.discount_percent, article.created_at, article.updated_at,
            article.variant_group_id, article_variant_group.base_name as variant_base_name,
            (SELECT origin.code FROM article origin
             WHERE origin.variant_group_id = article.variant_group_id
             ORDER BY EXISTS (SELECT 1 FROM article_option_value WHERE article_option_value.article_id = origin.id),
                      origin.id
             LIMIT 1) as variant_origin_code,
            COALESCE(article_variant_group.base_orderable, 0) as base_orderable
     FROM article
     LEFT JOIN article_variant_group ON article_variant_group.id = article.variant_group_id";

pub struct ArticleRepository;

impl ArticleRepository {
    pub async fn list(pool: &SqlitePool) -> Result<Vec<Article>, AppError> {
        let rows = sqlx::query_as::<_, ArticleRow>(&format!("{SELECT_FROM} ORDER BY article.name"))
            .fetch_all(pool)
            .await?;
        Self::with_details(pool, rows).await
    }

    /// All variants of one product, the given group's members.
    pub async fn list_variant_group(pool: &SqlitePool, group_id: i64) -> Result<Vec<Article>, AppError> {
        let rows = sqlx::query_as::<_, ArticleRow>(&format!(
            "{SELECT_FROM} WHERE article.variant_group_id = ? ORDER BY article.name"
        ))
        .bind(group_id)
        .fetch_all(pool)
        .await?;
        Self::with_details(pool, rows).await
    }

    pub async fn find_by_id(pool: &SqlitePool, id: i64) -> Result<Option<Article>, AppError> {
        let row = sqlx::query_as::<_, ArticleRow>(&format!("{SELECT_FROM} WHERE article.id = ?"))
            .bind(id)
            .fetch_optional(pool)
            .await?;

        match row {
            Some(row) => Ok(Self::with_details(pool, vec![row]).await?.pop()),
            None => Ok(None),
        }
    }

    async fn with_details(pool: &SqlitePool, rows: Vec<ArticleRow>) -> Result<Vec<Article>, AppError> {
        let ids: Vec<i64> = rows.iter().map(|r| r.id).collect();
        let mut components_by_article = Self::components_for(pool, &ids).await?;
        let mut options_by_article = Self::options_for(pool, &ids).await?;
        let mut group_ids: Vec<i64> = rows.iter().filter_map(|r| r.variant_group_id).collect();
        group_ids.sort_unstable();
        group_ids.dedup();
        let offered_by_group = Self::offered_values_for(pool, &group_ids).await?;

        Ok(rows
            .into_iter()
            .map(|row| {
                let components = components_by_article.remove(&row.id).unwrap_or_default();
                let options = options_by_article.remove(&row.id).unwrap_or_default();
                let offered = row.variant_group_id.and_then(|id| offered_by_group.get(&id)).cloned().unwrap_or_default();
                row.into_domain(components, options, offered)
            })
            .collect())
    }

    /// The values the base articles of the given variant groups are offered
    /// in, by group.
    async fn offered_values_for(
        pool: &SqlitePool,
        group_ids: &[i64],
    ) -> Result<HashMap<i64, Vec<ArticleOption>>, AppError> {
        if group_ids.is_empty() {
            return Ok(HashMap::new());
        }
        let placeholders = group_ids.iter().map(|_| "?").collect::<Vec<_>>().join(", ");
        let query = format!(
            "SELECT offered.variant_group_id as article_id,
                    option_group.id as option_group_id, option_group.name as option_group_name,
                    option_value.id as option_value_id, option_value.value as value
             FROM article_variant_group_offered_value offered
             JOIN option_value ON option_value.id = offered.option_value_id
             JOIN option_group ON option_group.id = option_value.option_group_id
             WHERE offered.variant_group_id IN ({placeholders})
             ORDER BY option_group.name, option_value.position"
        );
        let mut q = sqlx::query_as::<_, ArticleOptionRow>(&query);
        for id in group_ids {
            q = q.bind(id);
        }
        Ok(group_options(q.fetch_all(pool).await?))
    }

    async fn options_for(
        pool: &SqlitePool,
        article_ids: &[i64],
    ) -> Result<HashMap<i64, Vec<ArticleOption>>, AppError> {
        if article_ids.is_empty() {
            return Ok(HashMap::new());
        }
        let placeholders = article_ids.iter().map(|_| "?").collect::<Vec<_>>().join(", ");
        let query = format!(
            "{OPTION_ROWS}
             WHERE article_option_value.article_id IN ({placeholders})
             ORDER BY article_option_value.article_id, article_option_value.position"
        );
        let mut q = sqlx::query_as::<_, ArticleOptionRow>(&query);
        for id in article_ids {
            q = q.bind(id);
        }
        Ok(group_options(q.fetch_all(pool).await?))
    }

    /// The given option values with their option group, by id; unknown ids
    /// are missing.
    pub async fn option_values_by_id(
        pool: &SqlitePool,
        option_value_ids: &[i64],
    ) -> Result<HashMap<i64, ArticleOption>, AppError> {
        if option_value_ids.is_empty() {
            return Ok(HashMap::new());
        }
        let placeholders = option_value_ids.iter().map(|_| "?").collect::<Vec<_>>().join(", ");
        let query = format!(
            "SELECT option_group.id as option_group_id, option_group.name as option_group_name,
                    option_value.id as option_value_id, option_value.value as value
             FROM option_value
             JOIN option_group ON option_group.id = option_value.option_group_id
             WHERE option_value.id IN ({placeholders})"
        );
        let mut q = sqlx::query_as::<_, ArticleOption>(&query);
        for id in option_value_ids {
            q = q.bind(id);
        }
        Ok(q.fetch_all(pool).await?.into_iter().map(|o| (o.option_value_id, o)).collect())
    }

    async fn components_for(
        pool: &SqlitePool,
        article_ids: &[i64],
    ) -> Result<HashMap<i64, Vec<ArticleComponentDetail>>, AppError> {
        if article_ids.is_empty() {
            return Ok(HashMap::new());
        }
        let placeholders = article_ids.iter().map(|_| "?").collect::<Vec<_>>().join(", ");
        let query = format!(
            "SELECT article_component.article_id as article_id,
                    article_component.component_article_id as component_article_id,
                    article.code as code, article.name as name, article.internal_number as internal_number,
                    COALESCE(article_component.price_override_cents, article.price_cents) as price_cents
             FROM article_component
             JOIN article ON article_component.component_article_id = article.id
             WHERE article_component.article_id IN ({placeholders})
             ORDER BY article.name"
        );
        let mut q = sqlx::query_as::<_, ArticleComponentRow>(&query);
        for id in article_ids {
            q = q.bind(id);
        }
        let rows = q.fetch_all(pool).await?;

        let mut grouped: HashMap<i64, Vec<ArticleComponentDetail>> = HashMap::new();
        for row in rows {
            grouped.entry(row.article_id).or_default().push(ArticleComponentDetail {
                component_article_id: row.component_article_id,
                code: row.code,
                name: row.name,
                internal_number: row.internal_number,
                price_cents: row.price_cents,
            });
        }
        Ok(grouped)
    }

    async fn replace_component_links(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        article_id: i64,
        links: &[NewArticleComponentLink],
    ) -> Result<(), AppError> {
        sqlx::query("DELETE FROM article_component WHERE article_id = ?")
            .bind(article_id)
            .execute(&mut **tx)
            .await?;

        for link in links {
            sqlx::query(
                "INSERT INTO article_component (article_id, component_article_id, price_override_cents) VALUES (?, ?, ?)",
            )
            .bind(article_id)
            .bind(link.component_article_id)
            .bind(link.price_override_cents)
            .execute(&mut **tx)
            .await?;
        }
        Ok(())
    }

    /// How many articles have this one attached as a component.
    pub async fn count_component_uses(pool: &SqlitePool, id: i64) -> Result<i64, AppError> {
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM article_component WHERE component_article_id = ?")
            .bind(id)
            .fetch_one(pool)
            .await?;
        Ok(count)
    }

    pub async fn code_exists(pool: &SqlitePool, code: &str) -> Result<bool, AppError> {
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM article WHERE code = ?")
            .bind(code)
            .fetch_one(pool)
            .await?;
        Ok(count > 0)
    }

    pub async fn create(
        pool: &SqlitePool,
        code: &str,
        input: &NewArticle,
    ) -> Result<Article, AppError> {
        let mut tx = pool.begin().await?;
        let id = Self::create_in(&mut tx, code, input).await?;
        tx.commit().await?;

        Self::find_by_id(pool, id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Artikel {id} nach dem Anlegen nicht gefunden")))
    }

    /// Inserts the article and its component links; returns the id.
    pub async fn create_in(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        code: &str,
        input: &NewArticle,
    ) -> Result<i64, AppError> {
        let id = sqlx::query(
            "INSERT INTO article (code, name, product_group_id, product_subgroup_id, internal_number, description, is_finishing, price_cents, stock, active, discontinued, discount_percent)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
        )
        .bind(code)
        .bind(&input.name)
        .bind(input.product_group_id)
        .bind(input.product_subgroup_id)
        .bind(&input.internal_number)
        .bind(&input.description)
        .bind(input.is_finishing)
        .bind(input.price_cents)
        .bind(input.stock)
        .bind(input.discontinued)
        .bind(input.discount_percent)
        .execute(&mut **tx)
        .await?
        .last_insert_rowid();

        Self::replace_component_links(tx, id, &input.component_links).await?;
        Ok(id)
    }

    /// Saves the article. With a base name it belongs to a product (as a
    /// variant, or as its base article without options): it joins a new
    /// variant group if it had none, and the group's base name (and so the
    /// names of all its variants) follows. Without one it leaves its group.
    pub async fn update(
        pool: &SqlitePool,
        input: &UpdateArticle,
        variant_base_name: Option<&str>,
        restructure: &ProductRestructure,
    ) -> Result<Article, AppError> {
        let mut tx = pool.begin().await?;
        Self::update_fields_in(&mut tx, input).await?;
        Self::replace_component_links(&mut tx, input.id, &input.component_links).await?;
        Self::replace_options(&mut tx, input.id, &input.option_value_ids).await?;

        let current_group: Option<i64> = sqlx::query_scalar("SELECT variant_group_id FROM article WHERE id = ?")
            .bind(input.id)
            .fetch_one(&mut *tx)
            .await?;
        match (variant_base_name, current_group) {
            (Some(base_name), Some(group_id)) => {
                Self::set_variant_base_name(&mut tx, group_id, base_name).await?;
                // Its order of the option groups applies to all variants; the
                // base article has none and keeps theirs.
                Self::apply_option_order(&mut tx, group_id, &input.option_value_ids).await?;
                if input.option_value_ids.is_empty() {
                    // The base article's changes to the product's option groups.
                    for value_id in &restructure.new_option_value_ids {
                        sqlx::query(
                            "INSERT INTO article_option_value (article_id, position, option_value_id)
                             SELECT article.id,
                                    (SELECT MAX(position) + 1 FROM article_option_value WHERE article_id = article.id), ?
                             FROM article
                             WHERE article.variant_group_id = ?
                               AND EXISTS (SELECT 1 FROM article_option_value WHERE article_id = article.id)",
                        )
                        .bind(value_id)
                        .bind(group_id)
                        .execute(&mut *tx)
                        .await?;
                    }
                    if !restructure.group_order.is_empty() {
                        Self::apply_group_order(&mut tx, group_id, &restructure.group_order).await?;
                    }
                    Self::set_base_offer(&mut tx, group_id, input.base_orderable, &input.base_offered_value_ids)
                        .await?;
                    for state in &input.variant_states {
                        sqlx::query(
                            "UPDATE article SET active = ?, updated_at = CURRENT_TIMESTAMP
                             WHERE id = ? AND variant_group_id = ? AND active != ?",
                        )
                        .bind(state.active)
                        .bind(state.article_id)
                        .bind(group_id)
                        .bind(state.active)
                        .execute(&mut *tx)
                        .await?;
                    }
                }
            }
            (Some(base_name), None) => {
                let group_id = Self::create_variant_group(&mut tx, base_name).await?;
                Self::set_variant_group(&mut tx, input.id, Some(group_id)).await?;
                Self::refresh_variant_names(&mut tx, group_id).await?;
            }
            (None, Some(group_id)) => {
                Self::set_variant_group(&mut tx, input.id, None).await?;
                sqlx::query(
                    "DELETE FROM article_variant_group
                     WHERE id = ? AND NOT EXISTS (SELECT 1 FROM article WHERE variant_group_id = ?)",
                )
                .bind(group_id)
                .bind(group_id)
                .execute(&mut *tx)
                .await?;
            }
            (None, None) => {}
        }
        tx.commit().await?;

        Self::find_by_id(pool, input.id)
            .await?
            .ok_or_else(|| AppError::NotFound(format!("Artikel {} nicht gefunden", input.id)))
    }

    /// Puts the source into a variant group (a new one if it has none) with
    /// its options (none: the base article), and adds the new variants: each
    /// a copy of the source with its own number, options, internal number,
    /// price and stock, and the source's finishings. `order` is one
    /// variant's values, whose order of option groups applies to all.
    /// Returns the group and the new variants' ids.
    pub async fn create_variants(
        pool: &SqlitePool,
        source: &Article,
        base_name: &str,
        source_option_value_ids: &[i64],
        variants: &[(String, NewArticle, Vec<i64>)],
        order: &[i64],
    ) -> Result<(i64, Vec<i64>), AppError> {
        let mut tx = pool.begin().await?;
        let group_id = match source.variant_group_id {
            Some(group_id) => {
                Self::set_variant_base_name(&mut tx, group_id, base_name).await?;
                group_id
            }
            None => {
                let group_id = Self::create_variant_group(&mut tx, base_name).await?;
                Self::set_variant_group(&mut tx, source.id, Some(group_id)).await?;
                group_id
            }
        };
        Self::replace_options(&mut tx, source.id, source_option_value_ids).await?;
        if source_option_value_ids.is_empty() {
            // It is (or becomes) the base article, which has no stock.
            sqlx::query("UPDATE article SET stock = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND stock != 0")
                .bind(source.id)
                .execute(&mut *tx)
                .await?;
        }

        let mut ids = Vec::with_capacity(variants.len());
        for (code, article, options) in variants {
            let id = Self::create_in(&mut tx, code, article).await?;
            // Copied as stored, so a finishing without its own price here
            // keeps following the finishing's price.
            sqlx::query(
                "INSERT INTO article_component (article_id, component_article_id, price_override_cents)
                 SELECT ?, component_article_id, price_override_cents FROM article_component WHERE article_id = ?",
            )
            .bind(id)
            .bind(source.id)
            .execute(&mut *tx)
            .await?;
            Self::set_variant_group(&mut tx, id, Some(group_id)).await?;
            Self::replace_options(&mut tx, id, options).await?;
            ids.push(id);
        }
        Self::apply_option_order(&mut tx, group_id, order).await?;
        tx.commit().await?;
        Ok((group_id, ids))
    }

    /// For the Excel import: puts each article into its variant group (new
    /// ones are created) with its option values, or takes it out of its group
    /// (None). Names follow, and groups left without articles are deleted.
    pub async fn assign_variants_in(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        assignments: &[(i64, Option<VariantAssignment>)],
    ) -> Result<(), AppError> {
        let mut new_groups: HashMap<usize, i64> = HashMap::new();
        // Per group the order of a row of the file, for its other variants.
        let mut touched: Vec<(i64, &[i64])> = Vec::new();
        for (article_id, assignment) in assignments {
            let Some(assignment) = assignment else {
                Self::set_variant_group(tx, *article_id, None).await?;
                Self::replace_options(tx, *article_id, &[]).await?;
                continue;
            };
            let group_id = match assignment.target {
                VariantTarget::Group(id) => id,
                VariantTarget::New(key) => match new_groups.get(&key) {
                    Some(id) => *id,
                    None => {
                        let id = Self::create_variant_group(tx, &assignment.base_name).await?;
                        new_groups.insert(key, id);
                        id
                    }
                },
            };
            Self::set_variant_base_name(tx, group_id, &assignment.base_name).await?;
            Self::set_variant_group(tx, *article_id, Some(group_id)).await?;
            Self::replace_options(tx, *article_id, &assignment.option_value_ids).await?;
            if let Some(offer) = &assignment.base_offer {
                Self::set_base_offer(tx, group_id, offer.orderable, &offer.option_value_ids).await?;
            }
            // The base article has no options and so no order.
            match touched.iter_mut().find(|(id, _)| *id == group_id) {
                Some((_, order)) if order.is_empty() => *order = &assignment.option_value_ids,
                Some(_) => {}
                None => touched.push((group_id, &assignment.option_value_ids)),
            }
        }
        for (group_id, order) in touched {
            Self::apply_option_order(tx, group_id, order).await?;
        }
        sqlx::query(
            "DELETE FROM article_variant_group
             WHERE id NOT IN (SELECT variant_group_id FROM article WHERE variant_group_id IS NOT NULL)",
        )
        .execute(&mut **tx)
        .await?;
        Ok(())
    }

    async fn create_variant_group(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        base_name: &str,
    ) -> Result<i64, AppError> {
        Ok(sqlx::query("INSERT INTO article_variant_group (base_name) VALUES (?)")
            .bind(base_name)
            .execute(&mut **tx)
            .await?
            .last_insert_rowid())
    }

    async fn set_variant_base_name(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        group_id: i64,
        base_name: &str,
    ) -> Result<(), AppError> {
        sqlx::query("UPDATE article_variant_group SET base_name = ? WHERE id = ?")
            .bind(base_name)
            .bind(group_id)
            .execute(&mut **tx)
            .await?;
        Ok(())
    }

    /// Whether the group's base article can be ordered, and in which values.
    async fn set_base_offer(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        group_id: i64,
        orderable: bool,
        option_value_ids: &[i64],
    ) -> Result<(), AppError> {
        sqlx::query("UPDATE article_variant_group SET base_orderable = ? WHERE id = ?")
            .bind(orderable)
            .bind(group_id)
            .execute(&mut **tx)
            .await?;
        sqlx::query("DELETE FROM article_variant_group_offered_value WHERE variant_group_id = ?")
            .bind(group_id)
            .execute(&mut **tx)
            .await?;
        for id in option_value_ids {
            sqlx::query(
                "INSERT OR IGNORE INTO article_variant_group_offered_value (variant_group_id, option_value_id) VALUES (?, ?)",
            )
            .bind(group_id)
            .bind(id)
            .execute(&mut **tx)
            .await?;
        }
        Ok(())
    }

    async fn set_variant_group(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        article_id: i64,
        group_id: Option<i64>,
    ) -> Result<(), AppError> {
        sqlx::query("UPDATE article SET variant_group_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?")
            .bind(group_id)
            .bind(article_id)
            .execute(&mut **tx)
            .await?;
        Ok(())
    }

    async fn replace_options(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        article_id: i64,
        option_value_ids: &[i64],
    ) -> Result<(), AppError> {
        sqlx::query("DELETE FROM article_option_value WHERE article_id = ?")
            .bind(article_id)
            .execute(&mut **tx)
            .await?;
        for (position, option_value_id) in option_value_ids.iter().enumerate() {
            sqlx::query("INSERT INTO article_option_value (article_id, position, option_value_id) VALUES (?, ?, ?)")
                .bind(article_id)
                .bind(position as i64)
                .bind(option_value_id)
                .execute(&mut **tx)
                .await?;
        }
        Ok(())
    }

    /// After values of an option group were renamed: the names of all
    /// variants built from them.
    pub async fn refresh_names_using_option_group(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        option_group_id: i64,
    ) -> Result<(), AppError> {
        let group_ids: Vec<i64> = sqlx::query_scalar(
            "SELECT DISTINCT article.variant_group_id
             FROM article
             JOIN article_option_value ON article_option_value.article_id = article.id
             JOIN option_value ON option_value.id = article_option_value.option_value_id
             WHERE option_value.option_group_id = ? AND article.variant_group_id IS NOT NULL",
        )
        .bind(option_group_id)
        .fetch_all(&mut **tx)
        .await?;
        for group_id in group_ids {
            Self::refresh_variant_names(tx, group_id).await?;
        }
        Ok(())
    }

    /// Puts the options of every variant in the group into the order of the
    /// option groups of the given values (one variant's options), and
    /// rebuilds their names. A group a variant has beyond these keeps its
    /// place after them.
    async fn apply_option_order(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        group_id: i64,
        option_value_ids: &[i64],
    ) -> Result<(), AppError> {
        let mut order: Vec<i64> = Vec::with_capacity(option_value_ids.len());
        for id in option_value_ids {
            let option_group_id: i64 = sqlx::query_scalar("SELECT option_group_id FROM option_value WHERE id = ?")
                .bind(id)
                .fetch_one(&mut **tx)
                .await?;
            order.push(option_group_id);
        }
        Self::apply_group_order(tx, group_id, &order).await
    }

    /// Puts the options of every variant in the group into the given order
    /// of option groups and rebuilds their names. A group a variant has
    /// beyond these keeps its place after them.
    async fn apply_group_order(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        group_id: i64,
        order: &[i64],
    ) -> Result<(), AppError> {
        let rows = sqlx::query_as::<_, ArticleOptionRow>(&format!(
            "{OPTION_ROWS}
             JOIN article ON article.id = article_option_value.article_id
             WHERE article.variant_group_id = ?
             ORDER BY article_option_value.article_id, article_option_value.position"
        ))
        .bind(group_id)
        .fetch_all(&mut **tx)
        .await?;
        for (article_id, options) in group_options(rows) {
            let mut sorted: Vec<(usize, &ArticleOption)> = options.iter().enumerate().collect();
            sorted.sort_by_key(|(position, option)| {
                order.iter().position(|g| *g == option.option_group_id).unwrap_or(order.len() + position)
            });
            let ids: Vec<i64> = sorted.iter().map(|(_, o)| o.option_value_id).collect();
            if ids.iter().ne(options.iter().map(|o| &o.option_value_id)) {
                Self::replace_options(tx, article_id, &ids).await?;
            }
        }
        Self::refresh_variant_names(tx, group_id).await
    }

    /// Rebuilds the stored names of all articles in the group from its base
    /// name and their options.
    async fn refresh_variant_names(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        group_id: i64,
    ) -> Result<(), AppError> {
        let base_name: String = sqlx::query_scalar("SELECT base_name FROM article_variant_group WHERE id = ?")
            .bind(group_id)
            .fetch_one(&mut **tx)
            .await?;
        let rows = sqlx::query_as::<_, ArticleOptionRow>(&format!(
            "{OPTION_ROWS}
             JOIN article ON article.id = article_option_value.article_id
             WHERE article.variant_group_id = ?
             ORDER BY article_option_value.article_id, article_option_value.position"
        ))
        .bind(group_id)
        .fetch_all(&mut **tx)
        .await?;
        for (article_id, options) in group_options(rows) {
            sqlx::query(
                "UPDATE article SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND name != ?",
            )
            .bind(variant_name(&base_name, &options))
            .bind(article_id)
            .bind(variant_name(&base_name, &options))
            .execute(&mut **tx)
            .await?;
        }
        // The base article is named like the product.
        sqlx::query(
            "UPDATE article SET name = ?, updated_at = CURRENT_TIMESTAMP
             WHERE variant_group_id = ? AND name != ?
               AND NOT EXISTS (SELECT 1 FROM article_option_value WHERE article_option_value.article_id = article.id)",
        )
        .bind(&base_name)
        .bind(group_id)
        .bind(&base_name)
        .execute(&mut **tx)
        .await?;
        Ok(())
    }

    /// Updates the article's own fields; its component links stay as they are.
    pub async fn update_fields_in(
        tx: &mut sqlx::Transaction<'_, sqlx::Sqlite>,
        input: &UpdateArticle,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE article
             SET name = ?, product_group_id = ?, product_subgroup_id = ?, internal_number = ?, description = ?, is_finishing = ?, price_cents = ?, stock = ?, active = ?, discontinued = ?, discount_percent = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?",
        )
        .bind(&input.name)
        .bind(input.product_group_id)
        .bind(input.product_subgroup_id)
        .bind(&input.internal_number)
        .bind(&input.description)
        .bind(input.is_finishing)
        .bind(input.price_cents)
        .bind(input.stock)
        .bind(input.active)
        .bind(input.discontinued)
        .bind(input.discount_percent)
        .bind(input.id)
        .execute(&mut **tx)
        .await?;
        Ok(())
    }

    pub async fn deactivate(pool: &SqlitePool, id: i64) -> Result<(), AppError> {
        // An article no longer sold doesn't keep a place among the favorites.
        sqlx::query(
            "UPDATE article SET active = 0, favorite_position = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        )
        .bind(id)
        .execute(pool)
        .await?;
        Ok(())
    }

    /// Replaces the favorites: the articles get the places 0, 1, ... in this order.
    pub async fn set_favorites(pool: &SqlitePool, article_ids: &[i64]) -> Result<(), AppError> {
        let mut tx = pool.begin().await?;
        sqlx::query("UPDATE article SET favorite_position = NULL WHERE favorite_position IS NOT NULL")
            .execute(&mut *tx)
            .await?;
        for (position, id) in article_ids.iter().enumerate() {
            sqlx::query("UPDATE article SET favorite_position = ? WHERE id = ?")
                .bind(position as i64)
                .bind(id)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }
}

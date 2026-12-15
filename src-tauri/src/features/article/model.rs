use serde::{Deserialize, Serialize};

/// Another article attached to this one (e.g. a finishing applied to a
/// base article), with the price actually charged for it here (the
/// component's own price, unless overridden for this specific link).
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ArticleComponentDetail {
    pub component_article_id: i64,
    pub code: String,
    pub name: String,
    pub internal_number: Option<String>,
    pub price_cents: i64,
}

/// One option of a variant, e.g. Farbe = Rot: a value of an option group
/// ("Variantengruppe").
#[derive(Debug, Clone, PartialEq, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ArticleOption {
    pub option_group_id: i64,
    pub option_group_name: String,
    pub option_value_id: i64,
    pub value: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Article {
    pub id: i64,
    pub code: String,
    pub name: String,
    pub product_group_id: i64,
    pub product_subgroup_id: i64,
    /// Shown as "Interne Nr." in the app.
    pub internal_number: Option<String>,
    pub description: Option<String>,
    /// Only finishings can be attached to other articles as components.
    pub is_finishing: bool,
    pub price_cents: i64,
    pub stock: i64,
    pub active: bool,
    pub discontinued: bool,
    /// Place among the favorites at the checkout (from 0); None if it isn't one.
    pub favorite_position: Option<i64>,
    pub created_at: String,
    pub updated_at: String,
    pub components: Vec<ArticleComponentDetail>,
    /// price_cents plus the sum of all linked components' effective prices.
    pub total_price_cents: i64,
    /// Promotion in percent (0 = none).
    pub discount_percent: f64,
    /// What is actually charged: total_price_cents after the promotion,
    /// rounded to 5 Rappen.
    pub sale_price_cents: i64,
    /// Shared by all variants of one product; None for a stand-alone article.
    pub variant_group_id: Option<i64>,
    /// The group's name without options; `name` is this plus the option values.
    pub variant_base_name: Option<String>,
    /// Number of the product's "Stammartikel": its base article without
    /// options, or else its first article, the one the variants were made from.
    pub variant_origin_code: Option<String>,
    /// In display order; empty unless the article is a variant.
    pub options: Vec<ArticleOption>,
    /// Whether the product's base article can be ordered; false for an
    /// article on its own.
    pub base_orderable: bool,
    /// The values the product's base article can be ordered in, by option
    /// group and in the group's order.
    pub base_offered_options: Vec<ArticleOption>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewArticleComponentLink {
    pub component_article_id: i64,
    pub price_override_cents: Option<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewArticle {
    pub name: String,
    pub product_group_id: i64,
    pub product_subgroup_id: i64,
    pub internal_number: Option<String>,
    pub description: Option<String>,
    pub is_finishing: bool,
    pub price_cents: i64,
    pub stock: i64,
    pub discontinued: bool,
    pub discount_percent: f64,
    pub component_links: Vec<NewArticleComponentLink>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateArticle {
    pub id: i64,
    /// For a variant (non-empty `option_value_ids`) the base name shared by all
    /// variants; the stored name is built from it and the option values.
    pub name: String,
    pub product_group_id: i64,
    pub product_subgroup_id: i64,
    pub internal_number: Option<String>,
    pub description: Option<String>,
    pub is_finishing: bool,
    pub price_cents: i64,
    pub stock: i64,
    pub active: bool,
    pub discontinued: bool,
    pub discount_percent: f64,
    pub component_links: Vec<NewArticleComponentLink>,
    /// The article's option values in display order, at most one per option
    /// group. None at all makes a variant the base article of its product.
    pub option_value_ids: Vec<i64>,
    /// Takes the article out of its variant group; it keeps no options.
    #[serde(default)]
    pub leave_variant_group: bool,
    /// For a base article: whether it can be ordered, and in which values
    /// of the product's option groups.
    #[serde(default)]
    pub base_orderable: bool,
    #[serde(default)]
    pub base_offered_value_ids: Vec<i64>,
    /// For a base article: variants of its product taken off (inactive,
    /// kept for the history) or taken up again.
    #[serde(default)]
    pub variant_states: Vec<VariantState>,
    /// For a base article: the product's option groups in their new order,
    /// each once; none leaves them as they are. A group new to the product
    /// comes with the value all its variants get (no variants are added).
    #[serde(default)]
    pub product_option_groups: Vec<ProductOptionGroup>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductOptionGroup {
    pub option_group_id: i64,
    /// Only for a group new to the product.
    pub value_id: Option<i64>,
}

/// How a base article changes its product's option groups: the values of
/// new groups, given to every variant, and the order of all groups.
#[derive(Debug, Default)]
pub struct ProductRestructure {
    pub new_option_value_ids: Vec<i64>,
    pub group_order: Vec<i64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VariantState {
    pub article_id: i64,
    pub active: bool,
}

/// Creates further variants of an article in one go. Everything that isn't
/// given per variant is copied from the source article.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewArticleVariants {
    pub source_article_id: i64,
    /// Name without options, shared by all variants.
    pub base_name: String,
    /// The source's own option values, as they stay; none makes it (or
    /// keeps it) the product's base article without options.
    pub source_option_value_ids: Vec<i64>,
    pub variants: Vec<NewArticleVariant>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewArticleVariant {
    /// One value per option group of the product, in its order; none is
    /// the product's base article.
    pub option_value_ids: Vec<i64>,
    pub internal_number: Option<String>,
    pub price_cents: i64,
    pub stock: i64,
}

/// The stored name of a variant, e.g. "T-Shirt Marke X - Rot / M": a plain
/// hyphen, which is what people type when they search. The
/// frontend shows the same preview (`src/lib/articleVariant.ts`).
pub fn variant_name(base_name: &str, options: &[ArticleOption]) -> String {
    let base_name = base_name.trim();
    if options.is_empty() {
        return base_name.to_string();
    }
    let values: Vec<&str> = options.iter().map(|o| o.value.trim()).collect();
    format!("{base_name} - {}", values.join(" / "))
}

/// Which variant group an article goes into, for the Excel import.
#[derive(Debug, Clone, PartialEq)]
pub enum VariantTarget {
    Group(i64),
    /// A new group; the same number means the same new group.
    New(usize),
}

#[derive(Debug, Clone)]
pub struct VariantAssignment {
    pub target: VariantTarget,
    pub base_name: String,
    pub option_value_ids: Vec<i64>,
    /// For the product's base article: whether it can be ordered, and in
    /// which values.
    pub base_offer: Option<BaseOffer>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct BaseOffer {
    pub orderable: bool,
    pub option_value_ids: Vec<i64>,
}

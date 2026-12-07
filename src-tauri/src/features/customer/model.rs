use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Customer {
    pub id: i64,
    pub first_name: String,
    pub last_name: String,
    /// Street and house number in one line.
    pub street: Option<String>,
    pub postal_code: Option<String>,
    pub city: Option<String>,
    /// ISO 3166 code, e.g. "CH" or "DE".
    pub country: String,
    pub phone: Option<String>,
    pub mobile: Option<String>,
    pub email: Option<String>,
    /// "male" or "female"; used for the salutation on invoices.
    pub gender: Option<String>,
    /// "formal" (Sie) or "informal" (Du) on invoices and reminders.
    pub address_form: String,
    pub company: Option<String>,
    pub note: Option<String>,
    pub additional_info: Option<String>,
    pub active: bool,
    pub created_at: String,
    pub updated_at: String,
}

/// First and last name as far as known ("Anna Muster", "Anna", "Muster"),
/// or the company if neither is: a customer may be known by one of them only.
pub fn display_name(first_name: &str, last_name: &str, company: Option<&str>) -> String {
    let name = person_name(first_name, last_name);
    if name.is_empty() { company.unwrap_or_default().to_string() } else { name }
}

fn person_name(first_name: &str, last_name: &str) -> String {
    [first_name.trim(), last_name.trim()].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ")
}

impl Customer {
    /// The person's name; empty for a customer known by the company only.
    pub fn full_name(&self) -> String {
        person_name(&self.first_name, &self.last_name)
    }

    pub fn display_name(&self) -> String {
        display_name(&self.first_name, &self.last_name, self.company.as_deref())
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewCustomer {
    pub first_name: String,
    pub last_name: String,
    pub street: Option<String>,
    pub postal_code: Option<String>,
    pub city: Option<String>,
    pub country: String,
    pub phone: Option<String>,
    pub mobile: Option<String>,
    pub email: Option<String>,
    pub gender: Option<String>,
    pub address_form: String,
    pub company: Option<String>,
    pub note: Option<String>,
    pub additional_info: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCustomer {
    pub id: i64,
    pub active: bool,
    #[serde(flatten)]
    pub fields: NewCustomer,
}

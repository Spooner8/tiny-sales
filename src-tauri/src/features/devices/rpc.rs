//! Commands of a computer connected to the main till, run on the main till's
//! data exactly as if its own window had called them.
//!
//! Only commands about the shared data are offered. What belongs to one
//! computer stays there: its receipt printer and paper, files on its disk
//! (Excel, backups, PDFs to open or save) and the choice of the database.
//! The frontend (src/lib/api/client.ts) lists what a connected computer
//! keeps running itself (`LOCAL_COMMANDS`) and what only works directly at
//! the main till (`MAIN_ONLY_COMMANDS`).

use serde::de::DeserializeOwned;
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::error::AppError;
use crate::features::invoice::service::InvoiceService;
use crate::features::{
    article, company_profile, customer, customer_order, invoice, label_template, open_sale, option_group,
    note_preset, product_group, product_subgroup, sale, sale_return, settings,
};
use crate::state::AppState;

/// Tauri names the arguments in camelCase; the parameters are snake_case.
fn camel_case(name: &str) -> String {
    let mut result = String::with_capacity(name.len());
    let mut upper = false;
    for c in name.chars() {
        if c == '_' {
            upper = true;
        } else if upper {
            result.extend(c.to_uppercase());
            upper = false;
        } else {
            result.push(c);
        }
    }
    result
}

fn arg<T: DeserializeOwned>(args: &Value, name: &str) -> Result<T, AppError> {
    let value = args.get(camel_case(name)).cloned().unwrap_or(Value::Null);
    serde_json::from_value(value).map_err(|err| AppError::Validation(format!("Argument {name}: {err}")))
}

fn to_value<T: Serialize>(value: T) -> Result<Value, AppError> {
    serde_json::to_value(value).map_err(|err| AppError::Remote(format!("Antwort nicht lesbar: {err}")))
}

/// The commands offered, each as `module::command(arguments)`; the state is
/// passed first. Defines `OFFERED` and `dispatch_offered`.
macro_rules! offered {
    ($($module:ident :: $func:ident ( $($arg:ident),* );)*) => {
        /// The commands offered, by name.
        #[cfg_attr(not(test), allow(dead_code))]
        pub const OFFERED: &[&str] = &[$(stringify!($func)),*];

        async fn dispatch_offered(app: &AppHandle, command: &str, args: &Value) -> Option<Result<Value, AppError>> {
            match command {
                $(stringify!($func) => Some(
                    async {
                        $(let $arg = arg(args, stringify!($arg))?;)*
                        to_value($module::commands::$func(app.state::<AppState>(), $($arg),*).await?)
                    }
                    .await,
                ),)*
                _ => None,
            }
        }
    };
}

offered! {
    settings::get_database_error();
    settings::get_test_mode();
    company_profile::get_company_profile();
    company_profile::save_company_profile(input);
    note_preset::list_note_presets();
    note_preset::create_note_preset(input);
    note_preset::update_note_preset(input);
    note_preset::deactivate_note_preset(id);
    product_group::list_product_groups();
    product_group::create_product_group(input);
    product_group::update_product_group(input);
    product_group::deactivate_product_group(id);
    option_group::list_option_groups();
    option_group::create_option_group(input);
    option_group::update_option_group(input);
    option_group::deactivate_option_group(id);
    article::list_articles();
    article::create_article(input);
    article::update_article(input);
    article::create_article_variants(input);
    article::deactivate_article(id);
    article::set_article_favorites(article_ids);
    product_subgroup::list_product_subgroups();
    product_subgroup::create_product_subgroup(input);
    product_subgroup::update_product_subgroup(input);
    product_subgroup::deactivate_product_subgroup(id);
    open_sale::list_open_sales();
    open_sale::save_open_sale(input);
    open_sale::delete_open_sale(id);
    sale::create_sale(input);
    sale::list_sales(from, to);
    sale::get_sale(id);
    sale::get_sale_delivery_note(id);
    sale::set_sale_customer(id, customer_id);
    sale::get_revenue_by_day(from, to);
    sale::get_revenue_by_product_group(from, to);
    sale::get_revenue_by_article(from, to);
    sale_return::create_sale_return(input);
    sale_return::list_sale_returns(sale_id);
    label_template::list_label_templates();
    label_template::create_label_template(input);
    label_template::update_label_template(input);
    label_template::deactivate_label_template(id);
    customer::list_customers();
    customer::create_customer(input);
    customer::update_customer(input);
    customer::deactivate_customer(id);
    customer_order::list_customer_orders();
    customer_order::get_customer_order(id);
    customer_order::get_order_confirmation(id);
    customer_order::save_customer_order(input);
    customer_order::set_customer_order_status(id, status);
    customer_order::delete_customer_order(id);
    customer_order::complete_customer_order(input);
    invoice::list_invoices();
    invoice::get_invoice(id);
    invoice::set_invoice_paid_on(id, paid_on);
    invoice::cancel_invoice(id);
    invoice::create_invoice_reminder(invoice_id);
    invoice::get_invoice_reminder(id);
}

/// Commands about the calling computer's own till, which the server handles
/// itself as it knows which computer calls (see `computer_rpc` in server.rs).
#[cfg_attr(not(test), allow(dead_code))]
pub const HANDLED_BY_SERVER: &[&str] = &["customer_display_pairing", "publish_customer_display"];

/// Runs `command` for a connected computer. Besides the offered commands, the
/// PDFs of invoices and reminders can be checked, stored and fetched: they
/// are printed and opened where the user is, but stored with the data.
pub async fn dispatch(app: &AppHandle, command: &str, args: Value) -> Result<Value, AppError> {
    if let Some(result) = dispatch_offered(app, command, &args).await {
        return result;
    }
    let state = app.state::<AppState>();
    match command {
        "invoice_pdf_exists" => {
            let id: i64 = arg(&args, "id")?;
            to_value(InvoiceService::has_pdf(&*state.pool().await?, id).await?)
        }
        "put_invoice_pdf" => {
            let (id, pdf): (i64, Vec<u8>) = (arg(&args, "id")?, arg(&args, "pdf")?);
            to_value(InvoiceService::store_pdf(&*state.pool().await?, id, &pdf).await?)
        }
        "get_invoice_pdf" => {
            let id: i64 = arg(&args, "id")?;
            to_value(InvoiceService::pdf(&*state.pool().await?, id).await?)
        }
        "invoice_reminder_pdf_exists" => {
            let id: i64 = arg(&args, "id")?;
            to_value(InvoiceService::reminder_has_pdf(&*state.pool().await?, id).await?)
        }
        "put_invoice_reminder_pdf" => {
            let (id, pdf): (i64, Vec<u8>) = (arg(&args, "id")?, arg(&args, "pdf")?);
            to_value(InvoiceService::store_reminder_pdf(&*state.pool().await?, id, &pdf).await?)
        }
        "get_invoice_reminder_pdf" => {
            let id: i64 = arg(&args, "id")?;
            to_value(InvoiceService::reminder_pdf(&*state.pool().await?, id).await?)
        }
        _ => Err(AppError::Remote(format!(
            "«{command}» ist nur direkt an der Hauptkasse möglich, nicht auf einem verbundenen Computer"
        ))),
    }
}

/// The open sale `command` closes (completes or cancels): the other tills
/// drop its tab at once.
pub fn closed_open_sale(command: &str, args: &Value) -> Option<String> {
    let id = match command {
        "create_sale" => args.get("input")?.get("openSaleId")?,
        "delete_open_sale" => args.get("id")?,
        _ => return None,
    };
    id.as_str().map(String::from)
}

/// The open sale `command` opens or changes: the other tills show it as stored.
pub fn changed_open_sale(command: &str, args: &Value) -> Option<String> {
    match command {
        "save_open_sale" => args.get("input")?.get("id")?.as_str().map(String::from),
        _ => None,
    }
}

/// Whether the other computers must reload after `command`. Open sales
/// change with every scan and each computer keeps its own working copy of
/// them, so they don't count.
pub fn changes_data(command: &str) -> bool {
    let reads = ["list_", "get_", "invoice_pdf_exists", "invoice_reminder_pdf_exists"];
    !reads.iter().any(|prefix| command.starts_with(prefix))
        && !matches!(command, "save_open_sale" | "delete_open_sale")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arguments_are_named_as_the_frontend_sends_them() {
        assert_eq!(camel_case("paid_on"), "paidOn");
        assert_eq!(camel_case("invoice_id"), "invoiceId");
        assert_eq!(camel_case("id"), "id");
    }

    #[test]
    fn completing_or_cancelling_closes_the_open_sale_everywhere() {
        let sale = serde_json::json!({ "input": { "openSaleId": "a", "items": [] } });
        assert_eq!(closed_open_sale("create_sale", &sale).as_deref(), Some("a"));
        let order_sale = serde_json::json!({ "input": { "openSaleId": null } });
        assert_eq!(closed_open_sale("create_sale", &order_sale), None);
        assert_eq!(closed_open_sale("delete_open_sale", &serde_json::json!({ "id": "b" })).as_deref(), Some("b"));
        assert_eq!(closed_open_sale("save_open_sale", &serde_json::json!({ "id": "b" })), None);
        let saved = serde_json::json!({ "input": { "id": "c", "items": [] } });
        assert_eq!(changed_open_sale("save_open_sale", &saved).as_deref(), Some("c"));
        assert_eq!(changed_open_sale("create_sale", &sale), None);
    }

    #[test]
    fn reads_do_not_make_the_others_reload() {
        assert!(!changes_data("list_articles"));
        assert!(!changes_data("get_invoice_pdf"));
        assert!(!changes_data("save_open_sale"));
        assert!(changes_data("create_sale"));
        assert!(changes_data("put_invoice_pdf"));
    }

    /// The names in the list `const <name> = new Set([...])` of client.ts.
    fn frontend_list<'a>(client: &'a str, name: &str) -> Vec<&'a str> {
        let start = client.find(&format!("const {name} = new Set([")).expect(name);
        let end = start + client[start..].find("])").expect("end of the list");
        client[start..end].split('"').skip(1).step_by(2).collect()
    }

    /// Every command of the app is offered to connected computers, run by
    /// each computer itself, or only possible on the main till - exactly
    /// one of them, so a new command can't be forgotten.
    #[test]
    fn every_command_is_offered_local_or_main_only() {
        let lib = include_str!("../../lib.rs");
        let client = include_str!("../../../../src/lib/api/client.ts");
        let local = frontend_list(client, "LOCAL_COMMANDS");
        let main_only = frontend_list(client, "MAIN_ONLY_COMMANDS");

        let start = lib.find("generate_handler![").expect("command list");
        let end = start + lib[start..].find("])").expect("end of the command list");
        let commands: Vec<&str> = lib[start..end]
            .lines()
            .filter_map(|line| line.trim().trim_end_matches(',').rsplit("::").next())
            .filter(|name| !name.is_empty() && !name.contains('['))
            .collect();
        assert!(commands.len() > 50, "{commands:?}");
        for command in &commands {
            let places = [
                OFFERED.contains(command),
                HANDLED_BY_SERVER.contains(command),
                local.contains(command),
                main_only.contains(command),
            ];
            assert_eq!(
                places.iter().filter(|&&found| found).count(),
                1,
                "{command}: list it once, in OFFERED or HANDLED_BY_SERVER (rpc.rs) or LOCAL_COMMANDS or MAIN_ONLY_COMMANDS (client.ts)"
            );
        }
        for listed in OFFERED.iter().chain(HANDLED_BY_SERVER).chain(&local).chain(&main_only) {
            assert!(commands.contains(listed), "{listed} is listed but not a command");
        }
    }
}

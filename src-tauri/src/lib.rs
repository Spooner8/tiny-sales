mod config;
mod db;
mod error;
mod features;
mod money;
mod pdf;
mod state;

use tauri::Manager;

use state::AppState;

/// Windows shows the icon of the Start menu shortcut in the taskbar when it
/// can link the window to that shortcut. Its own identity keeps the window
/// apart from it, so the taskbar shows the window icon in the chosen colour.
/// It has to differ from the app identifier, which the shortcut may carry.
#[cfg(windows)]
fn set_taskbar_identity() {
    use windows_sys::core::w;
    use windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;

    // Safety: a constant, null-terminated string, set before any window exists.
    // A failure only means that the taskbar shows the blue icon of the shortcut.
    unsafe {
        SetCurrentProcessExplicitAppUserModelID(w!("TinySales.Window"));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    set_taskbar_identity();

    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let app_handle = app.handle().clone();
            let state = tauri::async_runtime::block_on(async move {
                let mut cfg = config::load_config(&app_handle).unwrap_or_default();
                let prod_path = config::prod_db_path(&app_handle, &cfg)
                    .expect("could not determine default db path");
                let db_path = config::active_db_path(&app_handle, &cfg)
                    .expect("could not determine db path");

                // Without a database the window still opens and shows why,
                // so an update or another database can be chosen there.
                let pool = db::connect_and_migrate(&db_path).await.map_err(|err| err.to_string());

                cfg.db_path = Some(prod_path.to_string_lossy().to_string());
                let _ = config::save_config(&app_handle, &cfg);

                AppState {
                    pool: tokio::sync::Mutex::new(pool),
                    db_path: tokio::sync::Mutex::new(db_path.to_string_lossy().to_string()),
                    test_mode: tokio::sync::Mutex::new(cfg.test_mode),
                }
            });

            app.manage(state);
            let cfg = config::load_config(app.handle()).unwrap_or_default();
            features::devices::init(app.handle(), &cfg);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            features::settings::commands::get_db_path,
            features::settings::commands::get_database_error,
            features::settings::commands::retry_database,
            features::settings::commands::open_database,
            features::settings::commands::create_database,
            features::settings::commands::backup_database,
            features::settings::commands::restore_database,
            features::settings::commands::get_test_mode,
            features::settings::commands::set_test_mode,
            features::settings::commands::get_receipt_paper_size,
            features::settings::commands::set_receipt_paper_size,
            features::card_terminal::commands::get_card_terminal_settings,
            features::card_terminal::commands::save_card_terminal_settings,
            features::card_terminal::commands::setup_card_terminal,
            features::card_terminal::commands::test_card_terminal,
            features::card_terminal::commands::start_card_payment,
            features::card_terminal::commands::get_card_payment,
            features::card_terminal::commands::cancel_card_payment,
            features::card_terminal::commands::clear_card_payment,
            features::card_terminal::commands::list_card_payments,
            features::card_terminal::commands::forget_card_terminal,
            features::card_terminal::commands::refund_card_payment,
            features::card_terminal::commands::retry_card_refund,
            features::card_terminal::commands::clear_card_refund,
            features::card_terminal::commands::list_card_refunds,
            features::receipt_printer::commands::get_receipt_printer_settings,
            features::receipt_printer::commands::save_receipt_printer_settings,
            features::receipt_printer::commands::list_receipt_printer_ports,
            features::receipt_printer::commands::print_receipt,
            features::receipt_printer::commands::preview_receipt,
            features::receipt_printer::commands::open_cash_drawer,
            features::receipt_printer::commands::print_receipt_printer_test,
            features::receipt_printer::commands::test_cash_drawer,
            features::company_profile::commands::get_company_profile,
            features::company_profile::commands::save_company_profile,
            features::note_preset::commands::list_note_presets,
            features::note_preset::commands::create_note_preset,
            features::note_preset::commands::update_note_preset,
            features::note_preset::commands::deactivate_note_preset,
            features::product_group::commands::list_product_groups,
            features::product_group::commands::create_product_group,
            features::product_group::commands::update_product_group,
            features::product_group::commands::deactivate_product_group,
            features::option_group::commands::list_option_groups,
            features::option_group::commands::create_option_group,
            features::option_group::commands::update_option_group,
            features::option_group::commands::deactivate_option_group,
            features::article::commands::list_articles,
            features::article::commands::create_article,
            features::article::commands::update_article,
            features::article::commands::create_article_variants,
            features::article::commands::deactivate_article,
            features::article::commands::set_article_favorites,
            features::product_subgroup::commands::list_product_subgroups,
            features::product_subgroup::commands::create_product_subgroup,
            features::product_subgroup::commands::update_product_subgroup,
            features::product_subgroup::commands::deactivate_product_subgroup,
            features::open_sale::commands::list_open_sales,
            features::open_sale::commands::save_open_sale,
            features::open_sale::commands::delete_open_sale,
            features::sale::commands::create_sale,
            features::sale::commands::list_sales,
            features::sale::commands::get_sale,
            features::sale::commands::get_sale_delivery_note,
            features::sale::commands::set_sale_customer,
            features::sale::commands::get_revenue_by_day,
            features::sale::commands::get_revenue_by_product_group,
            features::sale::commands::get_revenue_by_article,
            features::sale_return::commands::create_sale_return,
            features::sale_return::commands::list_sale_returns,
            features::label_template::commands::list_label_templates,
            features::label_template::commands::create_label_template,
            features::label_template::commands::update_label_template,
            features::label_template::commands::deactivate_label_template,
            features::customer::commands::list_customers,
            features::customer::commands::create_customer,
            features::customer::commands::update_customer,
            features::customer::commands::deactivate_customer,
            features::customer_order::commands::list_customer_orders,
            features::customer_order::commands::get_customer_order,
            features::customer_order::commands::get_order_confirmation,
            features::customer_order::commands::save_customer_order,
            features::customer_order::commands::set_customer_order_status,
            features::customer_order::commands::delete_customer_order,
            features::customer_order::commands::complete_customer_order,
            features::excel::commands::export_articles,
            features::excel::commands::preview_article_import,
            features::excel::commands::apply_article_import,
            features::excel::commands::export_customers,
            features::excel::commands::preview_customer_import,
            features::excel::commands::apply_customer_import,
            features::excel::commands::export_option_groups,
            features::excel::commands::preview_option_group_import,
            features::excel::commands::apply_option_group_import,
            features::invoice::commands::list_invoices,
            features::invoice::commands::get_invoice,
            features::invoice::commands::store_invoice_pdf,
            features::invoice::commands::open_invoice_pdf,
            features::invoice::commands::save_invoice_pdf,
            features::invoice::commands::set_invoice_paid_on,
            features::invoice::commands::cancel_invoice,
            features::invoice::commands::create_invoice_reminder,
            features::invoice::commands::get_invoice_reminder,
            features::invoice::commands::store_invoice_reminder_pdf,
            features::invoice::commands::open_invoice_reminder_pdf,
            features::invoice::commands::save_invoice_reminder_pdf,
            features::devices::commands::get_sharing_status,
            features::devices::commands::start_sharing,
            features::devices::commands::stop_sharing,
            features::devices::commands::disconnect_device,
            features::devices::commands::new_computer_code,
            features::devices::commands::renew_phone_code,
            features::devices::commands::announce_change,
            features::devices::commands::customer_display_pairing,
            features::devices::commands::publish_customer_display,
            features::devices::commands::get_remote_status,
            features::devices::commands::connect_to_main,
            features::devices::commands::disconnect_from_main,
            features::devices::commands::remote_invoke,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

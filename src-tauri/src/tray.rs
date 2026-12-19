use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager,
};

use crate::{menu_text, platform, AppState};

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let txt = menu_text::tray_text();
    let show_item = MenuItem::with_id(app, "show", &txt.show, true, None::<&str>)?;
    let settings_item = MenuItem::with_id(app, "settings", &txt.settings, true, None::<&str>)?;
    let check_update_item = MenuItem::with_id(app, "check_update", &txt.check_update, true, None::<&str>)?;
    let open_out_item = MenuItem::with_id(app, "open_output", &txt.open_output, true, None::<&str>)?;
    let quit_keep_item = MenuItem::with_id(app, "quit_keep_service", &txt.quit_keep_service, true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", &txt.quit, true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &show_item,
            &settings_item,
            &check_update_item,
            &open_out_item,
            &quit_keep_item,
            &quit_item,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .tooltip(&txt.tooltip)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main_window(app),
            "settings" => open_settings_view(app),
            "check_update" => {
                open_settings_view_with_hash(app, "settings-update");
                let _ = tauri::Emitter::emit(app, "app-update-check-requested", ());
            }
            "open_output" => {
                let state = app.state::<AppState>();
                let cfg = state.config.lock().unwrap().clone();
                if let Some(dir) = cfg.resolved_out_dir() {
                    let _ = platform::process::open_in_file_manager(&dir);
                }
            }
            "quit_keep_service" => {
                let state = app.state::<AppState>();
                state.supervisor.lock().unwrap().detach_all();
                app.exit(0);
            }
            "quit" => {
                let state = app.state::<AppState>();
                let cfg = state.config.lock().unwrap().clone();
                state.supervisor.lock().unwrap().stop_all(&cfg);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

pub fn open_settings_view(app: &AppHandle) {
    open_settings_view_with_hash(app, "settings");
}

pub(crate) fn open_settings_view_with_hash(app: &AppHandle, hash: &str) {
    if let Some(win) = app.get_webview_window("main") {
        let target = format!("{}#{hash}", desktop_base_url());
        if let Ok(url) = tauri::Url::parse(&target) {
            let _ = win.navigate(url);
        }
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

fn desktop_base_url() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "http://tauri.localhost/"
    }
    #[cfg(not(target_os = "windows"))]
    {
        "tauri://localhost/"
    }
}

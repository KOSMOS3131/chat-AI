#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WindowEvent,
};

struct TimerTrayState {
    stop_item: MenuItem<tauri::Wry>,
    base_icon: tauri::image::Image<'static>,
}

#[tauri::command]
fn set_timer_status(
    app: AppHandle,
    state: State<'_, TimerTrayState>,
    task_title: Option<String>,
) {
    match task_title {
        Some(title) => {
            let short_title: String = title.chars().take(36).collect();
            let _ = state
                .stop_item
                .set_text(format!("🔴 Остановить таймер — {short_title}"));
            let _ = state.stop_item.set_enabled(true);
            if let Some(tray) = app.tray_by_id("main-tray") {
                let mut rgba = state.base_icon.rgba().to_vec();
                let width = state.base_icon.width();
                let height = state.base_icon.height();
                let radius = width.min(height).max(8) / 5;
                let center_x = width as i32 - radius as i32 - 1;
                let center_y = height as i32 - radius as i32 - 1;
                for y in 0..height as i32 {
                    for x in 0..width as i32 {
                        let dx = x - center_x;
                        let dy = y - center_y;
                        if dx * dx + dy * dy <= (radius as i32) * (radius as i32) {
                            let offset = ((y as u32 * width + x as u32) * 4) as usize;
                            rgba[offset..offset + 4].copy_from_slice(&[240, 40, 50, 255]);
                        }
                    }
                }
                let _ = tray.set_icon(Some(tauri::image::Image::new_owned(
                    rgba,
                    width,
                    height,
                )));
                let _ = tray.set_tooltip(Some(format!("Таймер: {short_title}")));
            }
        }
        None => {
            let _ = state.stop_item.set_text("Таймер не запущен");
            let _ = state.stop_item.set_enabled(false);
            if let Some(tray) = app.tray_by_id("main-tray") {
                let _ = tray.set_icon(Some(state.base_icon.clone()));
                let _ = tray.set_tooltip(Some("AI Chat Manager"));
            }
        }
    }
}

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn set_task_prompt_visible(app: AppHandle, visible: bool) {
    if let Some(window) = app.get_webview_window("main") {
        if visible {
            let _ = window.set_always_on_top(true);
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        } else {
            let _ = window.set_always_on_top(false);
        }
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--background"]),
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            if std::env::args().any(|arg| arg == "--background") {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }
            let open = MenuItem::with_id(app, "open", "Открыть", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Выход", true, None::<&str>)?;
            let stop_timer = MenuItem::with_id(
                app,
                "stop-timer",
                "Таймер не запущен",
                false,
                None::<&str>,
            )?;
            let menu = Menu::with_items(app, &[&open, &stop_timer, &quit])?;
            let window_icon = app.default_window_icon().unwrap();
            let base_icon = tauri::image::Image::new_owned(
                window_icon.rgba().to_vec(),
                window_icon.width(),
                window_icon.height(),
            );
            app.manage(TimerTrayState {
                stop_item: stop_timer,
                base_icon: base_icon.clone(),
            });
            TrayIconBuilder::with_id("main-tray")
                .icon(base_icon)
                .tooltip("AI Chat Manager")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open" => show_main_window(app),
                    "stop-timer" => {
                        let _ = app.emit("tray-stop-timer", ());
                    }
                    "quit" => {
                        show_main_window(app);
                        let _ = app.emit("tray-quit", ());
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event {
                        show_main_window(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![set_timer_status, set_task_prompt_visible])
        .run(tauri::generate_context!())
        .expect("error while running AI Chat Manager");
}

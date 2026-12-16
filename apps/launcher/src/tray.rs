// System tray icon and single-instance handoff for the Windows launcher.
//
// A hidden window owns the notification-area icon so a second launch can find it with
// FindWindowW and ask it to focus (or reopen) the existing Edge app window instead of
// opening another one. The tray process stays alive while the icon is shown; its menu
// can focus the window or close the app.

use std::ffi::c_void;
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU32, AtomicUsize, Ordering};
use std::sync::OnceLock;
use std::time::Duration;

type HINSTANCE = *mut c_void;
type HWND = *mut c_void;
type HICON = *mut c_void;
type HMENU = *mut c_void;
type HBRUSH = *mut c_void;
type HCURSOR = *mut c_void;
type WPARAM = usize;
type LPARAM = isize;
type LRESULT = isize;
type UINT = u32;
type DWORD = u32;
type BOOL = i32;
type WNDPROC = Option<unsafe extern "system" fn(HWND, UINT, WPARAM, LPARAM) -> LRESULT>;
type WNDENUMPROC = Option<unsafe extern "system" fn(HWND, LPARAM) -> BOOL>;

const WM_USER: UINT = 0x0400;
const WM_TRAY: UINT = WM_USER + 1;
const WM_OPEN: UINT = WM_USER + 2;
const WM_DESTROY: UINT = 0x0002;
const WM_CLOSE: UINT = 0x0010;
const WM_LBUTTONUP: UINT = 0x0202;
const WM_LBUTTONDBLCLK: UINT = 0x0203;
const WM_RBUTTONUP: UINT = 0x0205;
const NIM_ADD: DWORD = 0;
const NIM_DELETE: DWORD = 2;
const NIF_MESSAGE: UINT = 0x0001;
const NIF_ICON: UINT = 0x0002;
const NIF_TIP: UINT = 0x0004;
const NIF_SHOWTIP: UINT = 0x0080;
const SW_RESTORE: i32 = 9;
const MF_STRING: UINT = 0x0000;
const TPM_RIGHTBUTTON: UINT = 0x0002;
const TPM_BOTTOMALIGN: UINT = 0x0020;
const TPM_RETURNCMD: UINT = 0x0100;
const TRAY_CLASS: &str = "OCBotTrayWindow";
const TRAY_TITLE: &str = "OC Bot";
const TRAY_UID: UINT = 1;

static TRAY_PORT: AtomicU16 = AtomicU16::new(0);
static TRAY_PROFILE: OnceLock<PathBuf> = OnceLock::new();
static TASKBAR_CREATED: AtomicU32 = AtomicU32::new(0);
static WINDOW_ICON: AtomicUsize = AtomicUsize::new(0);

#[repr(C)]
struct POINT {
    x: i32,
    y: i32,
}

#[repr(C)]
struct MSG {
    hwnd: HWND,
    message: UINT,
    w_param: WPARAM,
    l_param: LPARAM,
    time: DWORD,
    pt: POINT,
    private: DWORD,
}

#[repr(C)]
struct WNDCLASSW {
    style: UINT,
    lpfn_wnd_proc: WNDPROC,
    cb_cls_extra: i32,
    cb_wnd_extra: i32,
    h_instance: HINSTANCE,
    h_icon: HICON,
    h_cursor: HCURSOR,
    hbr_background: HBRUSH,
    lpsz_menu_name: *const u16,
    lpsz_class_name: *const u16,
}

#[repr(C)]
struct NOTIFYICONDATAW {
    cb_size: DWORD,
    h_wnd: HWND,
    u_id: UINT,
    u_flags: UINT,
    u_callback_message: UINT,
    h_icon: HICON,
    sz_tip: [u16; 128],
    dw_state: DWORD,
    dw_state_mask: DWORD,
    sz_info: [u16; 256],
    u_version: UINT,
    sz_info_title: [u16; 64],
    dw_info_flags: DWORD,
    guid_item: [u8; 16],
    h_balloon_icon: HICON,
}

#[repr(C)]
struct FocusState {
    found: HWND,
}

#[repr(C)]
struct CloseState {
    closed: u32,
}

extern "system" {
    fn GetModuleHandleW(name: *const u16) -> HINSTANCE;
    fn CreateMutexW(attributes: *mut c_void, initial: BOOL, name: *const u16) -> *mut c_void;
    fn GetLastError() -> DWORD;
    fn CloseHandle(handle: *mut c_void) -> BOOL;
}

#[link(name = "user32")]
extern "system" {
    fn RegisterClassW(class: *const WNDCLASSW) -> u16;
    fn CreateWindowExW(
        ex_style: DWORD,
        class_name: *const u16,
        window_name: *const u16,
        style: DWORD,
        x: i32,
        y: i32,
        width: i32,
        height: i32,
        parent: HWND,
        menu: HMENU,
        instance: HINSTANCE,
        param: *mut c_void,
    ) -> HWND;
    fn DefWindowProcW(hwnd: HWND, msg: UINT, w_param: WPARAM, l_param: LPARAM) -> LRESULT;
    fn GetMessageW(msg: *mut MSG, hwnd: HWND, min: UINT, max: UINT) -> BOOL;
    fn TranslateMessage(msg: *const MSG) -> BOOL;
    fn DispatchMessageW(msg: *const MSG) -> LRESULT;
    fn PostQuitMessage(code: i32);
    fn DestroyWindow(hwnd: HWND) -> BOOL;
    fn EnumWindows(callback: WNDENUMPROC, l_param: LPARAM) -> BOOL;
    fn GetWindowTextW(hwnd: HWND, text: *mut u16, max: i32) -> i32;
    fn GetClassNameW(hwnd: HWND, text: *mut u16, max: i32) -> i32;
    fn IsWindowVisible(hwnd: HWND) -> BOOL;
    fn IsIconic(hwnd: HWND) -> BOOL;
    fn ShowWindow(hwnd: HWND, command: i32) -> BOOL;
    fn SetForegroundWindow(hwnd: HWND) -> BOOL;
    fn PostMessageW(hwnd: HWND, msg: UINT, w_param: WPARAM, l_param: LPARAM) -> BOOL;
    fn FindWindowW(class_name: *const u16, window_name: *const u16) -> HWND;
    fn CreatePopupMenu() -> HMENU;
    fn AppendMenuW(menu: HMENU, flags: UINT, id: usize, text: *const u16) -> BOOL;
    fn TrackPopupMenu(menu: HMENU, flags: UINT, x: i32, y: i32, reserved: i32, owner: HWND, rect: *const c_void) -> BOOL;
    fn DestroyMenu(menu: HMENU) -> BOOL;
    fn GetCursorPos(point: *mut POINT) -> BOOL;
    fn LoadIconW(instance: HINSTANCE, name: *const u16) -> HICON;
    fn RegisterWindowMessageW(name: *const u16) -> UINT;
    fn GetSystemMetrics(index: i32) -> i32;
    fn PrivateExtractIconsW(file: *const u16, index: i32, width: i32, height: i32, icon: *mut HICON, icon_id: *mut UINT, icons: UINT, flags: UINT) -> UINT;
    fn SendMessageW(hwnd: HWND, msg: UINT, w_param: WPARAM, l_param: LPARAM) -> LRESULT;
    fn GetDpiForWindow(hwnd: HWND) -> UINT;
}

#[link(name = "shell32")]
extern "system" {
    fn Shell_NotifyIconW(message: DWORD, data: *mut NOTIFYICONDATAW) -> BOOL;
    fn ExtractIconExW(file: *const u16, index: i32, large: *mut HICON, small: *mut HICON, count: UINT) -> UINT;
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

fn copy_text(target: &mut [u16], text: &str) {
    if target.is_empty() { return; }
    for (slot, value) in target.iter_mut().zip(text.encode_utf16()) {
        *slot = value;
    }
    target[target.len() - 1] = 0;
}

fn current_exe() -> Option<std::path::PathBuf> {
    std::env::current_exe().ok()
}

unsafe fn load_tray_icon() -> HICON {
    if let Some(path) = current_exe() {
        let file = wide(&path.to_string_lossy());
        // Ask for the shell's small-icon size so high-DPI displays do not blur the icon.
        let size_x = GetSystemMetrics(49); // SM_CXSMICON
        let size_y = GetSystemMetrics(50); // SM_CYSMICON
        if size_x > 0 && size_y > 0 {
            let mut icon: HICON = std::ptr::null_mut();
            let mut icon_id: UINT = 0;
            if PrivateExtractIconsW(file.as_ptr(), 0, size_x, size_y, &mut icon, &mut icon_id, 1, 0) > 0 && !icon.is_null() {
                return icon;
            }
        }
        let mut large: HICON = std::ptr::null_mut();
        let mut small: HICON = std::ptr::null_mut();
        if ExtractIconExW(file.as_ptr(), 0, &mut large, &mut small, 1) > 0 {
            if !small.is_null() { return small; }
            if !large.is_null() { return large; }
        }
    }
    LoadIconW(GetModuleHandleW(std::ptr::null()), 32512 as *const u16)
}

unsafe fn icon_data(hwnd: HWND) -> NOTIFYICONDATAW {
    let mut data: NOTIFYICONDATAW = std::mem::zeroed();
    data.cb_size = std::mem::size_of::<NOTIFYICONDATAW>() as DWORD;
    data.h_wnd = hwnd;
    data.u_id = TRAY_UID;
    data.u_flags = NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_SHOWTIP;
    data.u_callback_message = WM_TRAY;
    data.h_icon = load_tray_icon();
    copy_text(&mut data.sz_tip, TRAY_TITLE);
    data
}

unsafe fn add_tray(hwnd: HWND) -> bool {
    let mut data = icon_data(hwnd);
    Shell_NotifyIconW(NIM_ADD, &mut data) != 0
}

unsafe fn remove_tray(hwnd: HWND) {
    let mut data: NOTIFYICONDATAW = std::mem::zeroed();
    data.cb_size = std::mem::size_of::<NOTIFYICONDATAW>() as DWORD;
    data.h_wnd = hwnd;
    data.u_id = TRAY_UID;
    Shell_NotifyIconW(NIM_DELETE, &mut data);
}

unsafe fn window_matches(hwnd: HWND) -> bool {
    if IsWindowVisible(hwnd) == 0 { return false; }
    let mut class_buf = [0u16; 128];
    let class_len = GetClassNameW(hwnd, class_buf.as_mut_ptr(), class_buf.len() as i32);
    if class_len <= 0 { return false; }
    let class_name = String::from_utf16_lossy(&class_buf[..class_len as usize]);
    if !class_name.contains("Chrome_WidgetWin") { return false; }
    let mut title_buf = [0u16; 512];
    let title_len = GetWindowTextW(hwnd, title_buf.as_mut_ptr(), title_buf.len() as i32);
    if title_len <= 0 { return false; }
    let title = String::from_utf16_lossy(&title_buf[..title_len as usize]);
    title.contains("OC Bot") || title.contains("OCBot")
}

unsafe extern "system" fn enum_focus(hwnd: HWND, l_param: LPARAM) -> BOOL {
    let state = &mut *(l_param as *mut FocusState);
    if window_matches(hwnd) {
        state.found = hwnd;
        return 0;
    }
    1
}

// Edge app windows take their taskbar icon from the page favicon, which Chromium
// rasterises at the wrong size on Windows. Set the window icon from our own resource
// so the taskbar uses an exact-size frame.
unsafe fn window_icon(hwnd: HWND) -> HICON {
    let cached = WINDOW_ICON.load(Ordering::Relaxed);
    if cached != 0 { return cached as HICON; }
    let dpi = GetDpiForWindow(hwnd);
    let scale = if dpi > 0 { dpi as f64 / 96.0 } else { 1.0 };
    let size = ((24.0 * scale).round() as i32).clamp(16, 256);
    if let Some(path) = current_exe() {
        let file = wide(&path.to_string_lossy());
        let mut icon: HICON = std::ptr::null_mut();
        let mut icon_id: UINT = 0;
        if PrivateExtractIconsW(file.as_ptr(), 0, size, size, &mut icon, &mut icon_id, 1, 0) > 0 && !icon.is_null() {
            WINDOW_ICON.store(icon as usize, Ordering::Relaxed);
            super::log_line(&format!("window icon loaded {}px", size));
            return icon;
        }
        super::log_line("window icon load failed");
    }
    std::ptr::null_mut()
}

unsafe extern "system" fn enum_set_icon(hwnd: HWND, _l_param: LPARAM) -> BOOL {
    if window_matches(hwnd) {
        let icon = window_icon(hwnd);
        if !icon.is_null() {
            SendMessageW(hwnd, 0x0080, 1, icon as LPARAM);
            SendMessageW(hwnd, 0x0080, 0, icon as LPARAM);
            static ONCE: AtomicBool = AtomicBool::new(false);
            if !ONCE.swap(true, Ordering::Relaxed) {
                super::log_line("window icon applied");
            }
        }
    }
    1
}

pub(crate) fn apply_window_icon_when_ready() {
    std::thread::spawn(|| {
        for _ in 0..80 {
            unsafe { EnumWindows(Some(enum_set_icon), 0); }
            std::thread::sleep(Duration::from_millis(250));
        }
    });
}

pub fn focus_existing_window() -> bool {
    unsafe {
        let mut state = FocusState { found: std::ptr::null_mut() };
        EnumWindows(Some(enum_focus), &mut state as *mut FocusState as LPARAM);
        if state.found.is_null() { return false; }
        if IsIconic(state.found) != 0 {
            ShowWindow(state.found, SW_RESTORE);
        }
        SetForegroundWindow(state.found);
        true
    }
}

unsafe extern "system" fn enum_close(hwnd: HWND, l_param: LPARAM) -> BOOL {
    let state = &mut *(l_param as *mut CloseState);
    if window_matches(hwnd) {
        PostMessageW(hwnd, WM_CLOSE, 0, 0);
        state.closed += 1;
    }
    1
}

fn close_existing_windows() {
    unsafe {
        let mut state = CloseState { closed: 0 };
        EnumWindows(Some(enum_close), &mut state as *mut CloseState as LPARAM);
    }
}

unsafe fn show_menu(hwnd: HWND) {
    let menu = CreatePopupMenu();
    if menu.is_null() { return; }
    let open_label = wide("打开 OC Bot");
    let exit_label = wide("退出 OC Bot");
    AppendMenuW(menu, MF_STRING, 15, open_label.as_ptr());
    AppendMenuW(menu, MF_STRING, 16, exit_label.as_ptr());
    let mut point = POINT { x: 0, y: 0 };
    GetCursorPos(&mut point);
    SetForegroundWindow(hwnd);
    let command = TrackPopupMenu(
        menu,
        TPM_RIGHTBUTTON | TPM_BOTTOMALIGN | TPM_RETURNCMD,
        point.x,
        point.y,
        0,
        hwnd,
        std::ptr::null(),
    );
    DestroyMenu(menu);
    if command == 15 {
        open_or_focus(hwnd);
    } else if command == 16 {
        quit_from_tray(hwnd);
    }
}

fn spawn_replacement() {
    if let Some(exe) = current_exe() {
        let mut command = Command::new(exe);
        command.creation_flags(0x0000_0008); // DETACHED_PROCESS
        let _ = command.spawn();
    }
}

unsafe fn open_or_focus(hwnd: HWND) {
    if focus_existing_window() {
        super::log_line("tray focused existing window");
        return;
    }
    let port = TRAY_PORT.load(Ordering::Relaxed);
    if port != 0 && super::port_open(port) {
        super::log_line("tray opening window");
        if let Some(profile) = TRAY_PROFILE.get() {
            super::open_window(port, profile);
        }
        return;
    }
    // The engine exited after being idle: hand off to a fresh launcher process.
    super::log_line("tray restarting launcher because the engine stopped");
    remove_tray(hwnd);
    DestroyWindow(hwnd);
    std::thread::sleep(Duration::from_millis(120));
    spawn_replacement();
}

unsafe fn quit_from_tray(hwnd: HWND) {
    close_existing_windows();
    remove_tray(hwnd);
    DestroyWindow(hwnd);
}

unsafe extern "system" fn wnd_proc(hwnd: HWND, msg: UINT, w_param: WPARAM, l_param: LPARAM) -> LRESULT {
    match msg {
        WM_TRAY => {
            let event = (l_param as u32) & 0xffff;
            if event == WM_LBUTTONUP || event == WM_LBUTTONDBLCLK {
                open_or_focus(hwnd);
            } else if event == WM_RBUTTONUP {
                show_menu(hwnd);
            }
            0
        }
        WM_OPEN => {
            open_or_focus(hwnd);
            0
        }
        WM_DESTROY => {
            remove_tray(hwnd);
            PostQuitMessage(0);
            0
        }
        _ => {
            let created = TASKBAR_CREATED.load(Ordering::Relaxed);
            if created != 0 && msg == created {
                // Explorer restarted and dropped every notification icon; put ours back.
                add_tray(hwnd);
                return 0;
            }
            DefWindowProcW(hwnd, msg, w_param, l_param)
        }
    }
}

// A named mutex keeps two simultaneous launches from both starting an engine before
// the first tray window exists. The first process owns it for its whole lifetime.
pub enum LaunchLock {
    Owned(*mut c_void),
    Existing,
}

impl Drop for LaunchLock {
    fn drop(&mut self) {
        if let LaunchLock::Owned(handle) = self {
            if !handle.is_null() {
                unsafe { CloseHandle(*handle); }
            }
        }
    }
}

pub fn acquire_launch_lock() -> LaunchLock {
    unsafe {
        let name = wide("Local\\OCBotLauncher");
        let handle = CreateMutexW(std::ptr::null_mut(), 0, name.as_ptr());
        if handle.is_null() {
            // If the mutex cannot be created, fall back to the tray-window check.
            return LaunchLock::Owned(std::ptr::null_mut());
        }
        if GetLastError() == 183 {
            CloseHandle(handle);
            return LaunchLock::Existing;
        }
        LaunchLock::Owned(handle)
    }
}

// Ask a running tray process to focus or reopen the app window.
pub fn signal_existing() -> bool {
    unsafe {
        let class = wide(TRAY_CLASS);
        let hwnd = FindWindowW(class.as_ptr(), std::ptr::null());
        if hwnd.is_null() { return false; }
        PostMessageW(hwnd, WM_OPEN, 0, 0) != 0
    }
}

pub fn run(port: u16, profile_dir: PathBuf) -> bool {
    unsafe {
        let instance = GetModuleHandleW(std::ptr::null());
        let class = wide(TRAY_CLASS);
        let taskbar_message = RegisterWindowMessageW(wide("TaskbarCreated").as_ptr());
        TASKBAR_CREATED.store(taskbar_message, Ordering::Relaxed);
        let class_struct = WNDCLASSW {
            style: 0,
            lpfn_wnd_proc: Some(wnd_proc),
            cb_cls_extra: 0,
            cb_wnd_extra: 0,
            h_instance: instance,
            h_icon: std::ptr::null_mut(),
            h_cursor: std::ptr::null_mut(),
            hbr_background: std::ptr::null_mut(),
            lpsz_menu_name: std::ptr::null(),
            lpsz_class_name: class.as_ptr(),
        };
        if RegisterClassW(&class_struct) == 0 {
            super::log_line("tray window class registration failed");
            return false;
        }
        let title = wide(TRAY_TITLE);
        let hwnd = CreateWindowExW(
            0,
            class.as_ptr(),
            title.as_ptr(),
            0,
            0,
            0,
            0,
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            instance,
            std::ptr::null_mut(),
        );
        if hwnd.is_null() {
            super::log_line("tray window creation failed");
            return false;
        }
        TRAY_PORT.store(port, Ordering::Relaxed);
        let _ = TRAY_PROFILE.set(profile_dir);
        if !add_tray(hwnd) {
            super::log_line("tray icon could not be added");
            DestroyWindow(hwnd);
            return false;
        }
        super::log_line("tray icon shown");
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        true
    }
}

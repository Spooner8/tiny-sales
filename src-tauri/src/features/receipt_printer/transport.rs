//! Sends printer commands to the printer.

use crate::error::AppError;

use super::model::{PrinterConnection, ReceiptPrinterSettings};

pub fn send(settings: &ReceiptPrinterSettings, data: &[u8]) -> Result<(), AppError> {
    match settings.connection {
        PrinterConnection::WindowsPrinter => windows_impl::send_to_printer(&settings.printer_name, data),
        PrinterConnection::SerialPort => windows_impl::send_to_serial_port(&settings.serial_port, data),
    }
}

/// Printers installed in Windows, sorted by name.
pub fn installed_printers() -> Vec<String> {
    let mut printers = windows_impl::installed_printers();
    printers.sort_by_key(|name| name.to_lowercase());
    printers
}

/// COM ports present right now, e.g. "COM3", sorted by number.
pub fn serial_ports() -> Vec<String> {
    let mut ports = windows_impl::serial_ports();
    ports.sort_by_key(|port| (port.trim_start_matches("COM").parse::<u32>().unwrap_or(u32::MAX), port.clone()));
    ports
}

#[cfg_attr(not(windows), allow(dead_code))]
fn send_error(target: &str, err: std::io::Error) -> AppError {
    AppError::Printer(format!("«{target}» ist nicht erreichbar ({err})"))
}

#[cfg(windows)]
mod windows_impl {
    use std::io::Write;
    use std::os::windows::io::AsRawHandle;
    use std::ptr::{null, null_mut};

    use windows_sys::Win32::Devices::Communication::{COMMTIMEOUTS, SetCommTimeouts};
    use windows_sys::Win32::Graphics::Printing::{
        ClosePrinter, DOC_INFO_1W, EndDocPrinter, EndPagePrinter, EnumPrintersW, OpenPrinterW, PRINTER_ENUM_CONNECTIONS,
        PRINTER_ENUM_LOCAL, PRINTER_HANDLE, PRINTER_INFO_4W, StartDocPrinterW, StartPagePrinter, WritePrinter,
    };
    use windows_sys::Win32::System::Registry::{
        HKEY, HKEY_LOCAL_MACHINE, KEY_READ, REG_SZ, RegCloseKey, RegEnumValueW, RegOpenKeyExW,
    };

    use super::send_error;
    use crate::error::AppError;

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Reads a null-terminated UTF-16 string.
    ///
    /// Safety: `ptr` is null or points to a null-terminated string.
    unsafe fn from_wide(ptr: *const u16) -> String {
        if ptr.is_null() {
            return String::new();
        }
        let mut len = 0;
        // Safety: the string is null-terminated.
        while unsafe { *ptr.add(len) } != 0 {
            len += 1;
        }
        // Safety: `len` characters before the terminator were just read.
        String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(ptr, len) })
    }

    struct Printer(PRINTER_HANDLE);

    impl Drop for Printer {
        fn drop(&mut self) {
            // Safety: the handle came from a successful OpenPrinterW.
            unsafe { ClosePrinter(self.0) };
        }
    }

    /// Passes `data` through the spooler unchanged (datatype RAW), so the
    /// driver doesn't render it as a page. The job waits in the queue while
    /// the printer is off.
    pub fn send_to_printer(name: &str, data: &[u8]) -> Result<(), AppError> {
        let fail = || send_error(name, std::io::Error::last_os_error());
        let printer_name = wide(name);
        let mut handle = PRINTER_HANDLE::default();
        // Safety: a valid, null-terminated name and an out-pointer to a handle.
        if unsafe { OpenPrinterW(printer_name.as_ptr(), &mut handle, null()) } == 0 {
            return Err(fail());
        }
        let printer = Printer(handle);

        // Drivers of the newer type 4 refuse RAW and take XPS_PASS instead.
        let started = ["RAW", "XPS_PASS"].into_iter().any(|datatype| {
            let mut doc_name = wide("Tiny Sales Quittung");
            let mut datatype = wide(datatype);
            let doc_info = DOC_INFO_1W {
                pDocName: doc_name.as_mut_ptr(),
                pOutputFile: null_mut(),
                pDatatype: datatype.as_mut_ptr(),
            };
            // Safety: an open printer and a DOC_INFO_1W whose strings outlive the call.
            unsafe { StartDocPrinterW(printer.0, 1, &doc_info) != 0 }
        });
        if !started {
            return Err(fail());
        }
        let written = write_job(&printer, data);
        // Safety: a document was started on this printer above.
        let ended = unsafe { EndDocPrinter(printer.0) } != 0;
        if !written || !ended {
            return Err(fail());
        }
        Ok(())
    }

    fn write_job(printer: &Printer, data: &[u8]) -> bool {
        // Safety: an open printer with a started document.
        if unsafe { StartPagePrinter(printer.0) } == 0 {
            return false;
        }
        let mut rest = data;
        while !rest.is_empty() {
            let chunk = &rest[..rest.len().min(u32::MAX as usize)];
            let mut written = 0u32;
            // Safety: `chunk` is valid for its length, `written` is an out-pointer.
            let ok = unsafe { WritePrinter(printer.0, chunk.as_ptr().cast(), chunk.len() as u32, &mut written) } != 0;
            if !ok || written == 0 {
                return false;
            }
            rest = &rest[written as usize..];
        }
        // Safety: a page was started above.
        unsafe { EndPagePrinter(printer.0) != 0 }
    }

    /// Writes `data` to a COM port. The port's speed is the one set in the
    /// Windows device manager; USB ports usually ignore it.
    pub fn send_to_serial_port(port: &str, data: &[u8]) -> Result<(), AppError> {
        // The \\.\ prefix is needed from COM10 on and harmless below.
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .open(format!(r"\\.\{port}"))
            .map_err(|err| send_error(port, err))?;

        // A printer that is off or out of paper must not block the app forever.
        let timeouts = COMMTIMEOUTS {
            ReadIntervalTimeout: 0,
            ReadTotalTimeoutMultiplier: 0,
            ReadTotalTimeoutConstant: 0,
            WriteTotalTimeoutMultiplier: 2,
            WriteTotalTimeoutConstant: 5000,
        };
        // Safety: the handle belongs to the open file, `timeouts` outlives the call.
        unsafe { SetCommTimeouts(file.as_raw_handle(), &timeouts) };

        file.write_all(data).and_then(|()| file.flush()).map_err(|err| send_error(port, err))
    }

    pub fn installed_printers() -> Vec<String> {
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        let mut needed = 0u32;
        let mut count = 0u32;
        // Safety: asks for the buffer size only.
        unsafe { EnumPrintersW(flags, null(), 4, null_mut(), 0, &mut needed, &mut count) };
        if needed == 0 {
            return Vec::new();
        }
        // u64 elements keep the PRINTER_INFO_4W structs in the buffer aligned.
        let mut buffer = vec![0u64; (needed as usize).div_ceil(8)];
        // Safety: the buffer holds `needed` bytes.
        let ok = unsafe {
            EnumPrintersW(flags, null(), 4, buffer.as_mut_ptr().cast(), needed, &mut needed, &mut count)
        };
        if ok == 0 {
            return Vec::new();
        }
        // Safety: on success the buffer starts with `count` PRINTER_INFO_4W.
        let infos = unsafe { std::slice::from_raw_parts(buffer.as_ptr().cast::<PRINTER_INFO_4W>(), count as usize) };
        infos
            .iter()
            // Safety: the names point into the buffer and are null-terminated.
            .map(|info| unsafe { from_wide(info.pPrinterName) })
            .filter(|name| !name.is_empty())
            .collect()
    }

    pub fn serial_ports() -> Vec<String> {
        let key_name = wide(r"HARDWARE\DEVICEMAP\SERIALCOMM");
        let mut key: HKEY = null_mut();
        // Safety: a valid key name and an out-pointer to the key.
        if unsafe { RegOpenKeyExW(HKEY_LOCAL_MACHINE, key_name.as_ptr(), 0, KEY_READ, &mut key) } != 0 {
            // The key only exists while a COM port is present.
            return Vec::new();
        }

        let mut ports = Vec::new();
        for index in 0.. {
            let mut name = [0u16; 256];
            let mut name_len = name.len() as u32;
            let mut value = [0u16; 64];
            let mut value_len = (value.len() * 2) as u32;
            let mut value_type = 0u32;
            // Safety: buffers with their sizes, in characters for the name and bytes for the value.
            let result = unsafe {
                RegEnumValueW(
                    key,
                    index,
                    name.as_mut_ptr(),
                    &mut name_len,
                    null(),
                    &mut value_type,
                    value.as_mut_ptr().cast(),
                    &mut value_len,
                )
            };
            if result != 0 {
                break;
            }
            if value_type == REG_SZ {
                let chars = (value_len as usize / 2).min(value.len());
                let port = String::from_utf16_lossy(&value[..chars]).trim_end_matches('\0').to_string();
                if !port.is_empty() {
                    ports.push(port);
                }
            }
        }
        // Safety: the key was opened above.
        unsafe { RegCloseKey(key) };
        ports
    }
}

/// The app only runs on Windows; this keeps the crate building elsewhere.
#[cfg(not(windows))]
mod windows_impl {
    use crate::error::AppError;

    fn unsupported() -> AppError {
        AppError::Printer("wird nur unter Windows unterstützt".into())
    }

    pub fn send_to_printer(_name: &str, _data: &[u8]) -> Result<(), AppError> {
        Err(unsupported())
    }

    pub fn send_to_serial_port(_port: &str, _data: &[u8]) -> Result<(), AppError> {
        Err(unsupported())
    }

    pub fn installed_printers() -> Vec<String> {
        Vec::new()
    }

    pub fn serial_ports() -> Vec<String> {
        Vec::new()
    }
}

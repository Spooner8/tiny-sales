//! Receipt printer (ESC/POS or Star Line Mode) and the cash drawer connected to it.

mod codepage;
pub mod commands;
mod layout;
pub mod model;
mod protocol;
pub mod service;
mod transport;

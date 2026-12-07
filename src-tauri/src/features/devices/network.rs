//! The addresses under which devices on the local network reach this computer.

use std::net::{IpAddr, Ipv4Addr};

use super::model::NetworkAddress;

/// Adapters of virtual machines and the like, which phones never share a network with.
const VIRTUAL_ADAPTERS: [&str; 7] = ["vethernet", "virtualbox", "vmware", "hyper-v", "wsl", "docker", "bluetooth"];

/// IPv4 addresses of the active network adapters, the likeliest first:
/// private networks such as 192.168.x.x before anything else.
pub fn local_addresses() -> Vec<(String, Ipv4Addr)> {
    let interfaces = if_addrs::get_if_addrs().unwrap_or_default();
    let mut addresses: Vec<(String, Ipv4Addr, bool)> = interfaces
        .into_iter()
        .filter(|interface| !interface.is_loopback() && !interface.is_link_local())
        .filter(|interface| interface.oper_status == if_addrs::IfOperStatus::Up)
        .filter_map(|interface| match interface.ip() {
            IpAddr::V4(ip) => {
                let name = interface.name.to_lowercase();
                let is_virtual = VIRTUAL_ADAPTERS.iter().any(|v| name.contains(v));
                Some((interface.name, ip, is_virtual))
            }
            IpAddr::V6(_) => None,
        })
        .collect();
    // Only if there is nothing else: a virtual adapter may be all there is.
    if addresses.iter().any(|(_, _, is_virtual)| !is_virtual) {
        addresses.retain(|(_, _, is_virtual)| !is_virtual);
    }
    addresses.sort_by_key(|(_, ip, _)| (!ip.is_private(), *ip));
    addresses.into_iter().map(|(name, ip, _)| (name, ip)).collect()
}

pub fn phone_url(ip: &Ipv4Addr, port: u16, secret: &str) -> String {
    format!("http://{ip}:{port}/#pair={secret}")
}

pub fn network_addresses(port: u16, secret: &str) -> Vec<NetworkAddress> {
    local_addresses()
        .into_iter()
        .map(|(adapter, ip)| NetworkAddress { phone_url: phone_url(&ip, port, secret), adapter, ip: ip.to_string() })
        .collect()
}

/// "192.168.1.20", "192.168.1.20:47800" or a pasted "http://192.168.1.20:47800/…"
/// as host and port.
pub fn normalize_address(input: &str, default_port: u16) -> Option<String> {
    let rest = input.trim();
    let rest = rest.strip_prefix("http://").or_else(|| rest.strip_prefix("https://")).unwrap_or(rest);
    let host_port = rest.split(['/', '#', '?']).next().unwrap_or("").trim();
    if host_port.is_empty() || host_port.contains(char::is_whitespace) {
        return None;
    }
    let (host, port) = match host_port.rsplit_once(':') {
        Some((host, port)) => (host, port.parse::<u16>().ok()?),
        None => (host_port, default_port),
    };
    if host.is_empty() || port == 0 {
        return None;
    }
    Some(format!("{host}:{port}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_are_taken_as_typed_or_pasted() {
        assert_eq!(normalize_address(" 192.168.1.20 ", 47800).as_deref(), Some("192.168.1.20:47800"));
        assert_eq!(normalize_address("192.168.1.20:5000", 47800).as_deref(), Some("192.168.1.20:5000"));
        assert_eq!(normalize_address("http://192.168.1.20:47800/#pair=abc", 1).as_deref(), Some("192.168.1.20:47800"));
        assert_eq!(normalize_address("kasse-1", 47800).as_deref(), Some("kasse-1:47800"));
        assert_eq!(normalize_address("", 47800), None);
        assert_eq!(normalize_address("192.168.1.20:abc", 47800), None);
    }
}

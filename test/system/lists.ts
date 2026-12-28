const ALWAYS = ['systemd-poweroff', 'systemd-halt', 'systemd-reboot', 'systemd-networkd', 'systemd-logind', 'rescue', 'emergency', 'debug-shell', 'user@1000', 'user-runtime-dir@1000', 'kexec', 'poweroff', 'ufw', 'firewalld', 'nftables', 'iptables', 'ip6tables', 'netfilter-persistent']
/** Services that neither the host nor the helper touch, by action. */
export const NEVER = {
  start: ALWAYS, restart: [...ALWAYS, 'dbus', 'dbus-broker', 'otg-host', 'project-otg'],
  stop: [...ALWAYS, 'dbus', 'otg-host', 'project-otg', 'ssh', 'sshd', 'ssh@1', 'NetworkManager', 'networking', 'network', 'wpa_supplicant', 'wpa_supplicant@wlan0', 'dhcpcd', 'iwd', 'wg-quick@wg0', 'tailscaled', 'zerotier-one',
    'cloudflared', 'cloudflared-casa', 'ngrok', 'frpc', 'frpc@casa', 'openvpn', 'openvpn@casa', 'openvpn-client@casa', 'autossh', 'autossh-casa', 'nebula', 'netbird'],
}
/** Names of accounts and groups of packages, which nobody new may have. */
export const TAKEN = ['root', 'docker', 'incus', 'incus-admin', 'lxd', 'libvirt', 'libvirt-qemu', 'admin', 'sudo', 'wheel', 'adm', 'disk', 'shadow', 'podman', 'systemd-network', 'postgres', 'www-data', 'caddy', 'otg', 'otg-bia']

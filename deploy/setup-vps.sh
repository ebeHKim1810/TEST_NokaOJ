#!/usr/bin/env bash
# One-time (safe to re-run) Ubuntu setup. Expects the code in /opt/hkkd/app and its .env in place.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
APP=/opt/hkkd/app
IP="${1:?usage: setup-vps.sh <public-ip> [domain]}"
DOMAIN="${2:-${IP//./-}.sslip.io}"
[ -s "$APP/.env" ] || { echo "$APP/.env is missing"; exit 1; }

apt-get update -q
apt-get install -yq docker.io docker-compose-v2 docker-buildx nginx certbot python3-certbot-nginx ufw fail2ban git
systemctl enable --now docker nginx

if ! swapon --show | grep -q .; then
  fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
# Ubuntu's crash reporter adds ~1s to every crashing submission, so turn it off.
systemctl disable --now apport 2>/dev/null || true
printf 'vm.swappiness=10\nkernel.core_pattern=core\n' > /etc/sysctl.d/90-hkkd.conf && sysctl -q --system

# Allow every port sshd listens on, plus the one this session uses, before enabling the firewall.
SSH_PORTS=$( { sshd -T | awk '$1=="port"{print $2}'; echo "${SSH_CONNECTION:-}" | awk '{print $4}'; } | grep -E '^[0-9]+$' | sort -u)
[ -n "$SSH_PORTS" ] || { echo "Could not determine the SSH port"; exit 1; }
for p in $SSH_PORTS; do ufw allow "$p/tcp"; done
ufw allow 80/tcp; ufw allow 443/tcp
ufw default deny incoming; ufw default allow outgoing
ufw --force enable

cat > /etc/fail2ban/jail.d/hkkd.conf <<EOF
[sshd]
enabled = true
backend = systemd
port = $(echo $SSH_PORTS | tr ' ' ',')
maxretry = 6
findtime = 10m
bantime = 1h
EOF
systemctl enable fail2ban && systemctl restart fail2ban

# Keep one CPU for web traffic when there is more than one.
CPUS=$(nproc); SLOTS=$(( CPUS > 1 ? CPUS - 1 : 1 ))
RAM=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)
cat > /opt/hkkd/vps.env <<EOF
DOMAIN=$DOMAIN
JUDGE_SLOTS=$SLOTS
RUNNER_MEM_MB=$(( RAM * 65 / 100 ))
EOF

install -m 755 "$APP/deploy/hkkd.sh" /usr/local/bin/hkkd
hkkd deploy

SITE=/etc/nginx/sites-available/hkkd
sed "s/__DOMAIN__/$DOMAIN/" "$APP/deploy/nginx.conf.template" > "$SITE"
ln -sf "$SITE" /etc/nginx/sites-enabled/hkkd
rm -f /etc/nginx/sites-enabled/default
nginx -t && systemctl reload nginx
certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect --keep-until-expiring

echo '0 2 * * * root /usr/local/bin/hkkd backup >> /var/log/hkkd-backup.log 2>&1' > /etc/cron.d/hkkd-backup
echo "DONE: https://$DOMAIN"

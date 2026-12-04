#!/usr/bin/env bash
# Private certificate authority for serving the game over HTTPS on a bare IP (no domain).
#
#   scripts/tls/holdem-ca.sh init <server-ip>    create the root certificate (valid 2 years)
#   scripts/tls/holdem-ca.sh issue               sign a server certificate (valid until the root expires)
#   scripts/tls/holdem-ca.sh rotate [server-ip]  new root + server certificate, before the old root expires
#   scripts/tls/holdem-ca.sh show                fingerprint and expiry dates
#
# Every player installs and trusts ca.crt. The server only ever gets server.key/server.crt (and
# the public ca.crt, for the install page): ca.key stays here, encrypted with a passphrase.
# Whoever has ca.key and the passphrase can mint certificates all those devices trust, so the
# root is limited to this one IP and to websites (nameConstraints + extendedKeyUsage below), and
# it lives 2 years: then `rotate` makes a new one and everyone installs it again.
#
# Keys are ECDSA P-384 with SHA-384: the NSA advisory of December 2026 flags 256-bit elliptic
# curves (P-256, X25519, Ed25519) and names RSA-3072 or P-384 for roots. Browsers do not take
# post-quantum (ML-DSA) certificates yet.
#
# Environment: HOLDEM_CA_DIR (default ~/holdem-ca), HOLDEM_CA_PASS (passphrase; asked otherwise),
# OPENSSL (default openssl; OpenSSL 3+ recommended over macOS's LibreSSL, see encrypt_key).
set -euo pipefail

CA_DIR="${HOLDEM_CA_DIR:-$HOME/holdem-ca}"
OPENSSL="${OPENSSL:-openssl}"
CURVE=P-384
DIGEST=-sha384
ROOT_DAYS=730     # 2 years: the certificate everyone installs
LEAF_DAYS_MAX=820 # Apple rejects server certificates valid for more than 825 days
LEAF_DAYS_MIN=14  # less than this left on the root: rotate instead

die() {
  echo "错误：$*" >&2
  exit 1
}

WORK=""
cleanup() {
  local status=$?
  [ -z "$WORK" ] || rm -rf "$WORK"
  exit "$status"
}
trap cleanup EXIT

# A private temp dir for one command (the unencrypted CA key lives there briefly).
start_work() {
  umask 077
  WORK="$(mktemp -d)"
}
end_work() {
  rm -rf "$WORK"
  WORK=""
}

# Runs openssl. Without a terminal (HOLDEM_CA_PASS given) stdin is /dev/null: OpenSSL 4.1 ignores
# -passin and tries to prompt when stdin is a pipe, failing to decrypt ca.key.
ossl() {
  if [ -n "${HOLDEM_CA_PASS:-}" ]; then
    "$OPENSSL" "$@" </dev/null
  else
    "$OPENSSL" "$@"
  fi
}

# openssl option giving the CA key passphrase: from HOLDEM_CA_PASS (via a file in the private
# temp dir), or nothing, and openssl asks on the terminal.
pass_opt() {
  if [ -n "${HOLDEM_CA_PASS:-}" ]; then
    printf '%s' "$HOLDEM_CA_PASS" >"$WORK/pass"
    printf '%s %s' "$1" "file:$WORK/pass"
  fi
}

new_ec_key() {
  ossl genpkey -algorithm EC -pkeyopt "ec_paramgen_curve:$CURVE" -pkeyopt ec_param_enc:named_curve -out "$1"
}

# Encrypts the CA key with AES-256, the passphrase stretched with scrypt (memory-hard: each guess
# costs ~16 MB and real time). LibreSSL (macOS's /usr/bin/openssl) has no scrypt and falls back to
# PBKDF2 with OpenSSL's default 2048 rounds.
encrypt_key() {
  local plain="$1" out="$2"
  if "$OPENSSL" pkcs8 -help 2>&1 | grep -q -- -scrypt; then
    # shellcheck disable=SC2046
    ossl pkcs8 -topk8 -v2 aes-256-cbc -scrypt -in "$plain" $(pass_opt -passout) -out "$out"
  else
    echo "提示：当前的 openssl（$("$OPENSSL" version)）不支持 scrypt，私钥只能用较弱的方式加密。"
    echo "      建议安装 OpenSSL 3（macOS：brew install openssl）后用 OPENSSL=... 指定，或者用一个足够长的口令。"
    # shellcheck disable=SC2046
    ossl pkey -in "$plain" -aes-256-cbc $(pass_opt -passout) -out "$out"
  fi
}

is_ipv4() {
  local ip="$1" part
  [[ "$ip" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || return 1
  IFS=. read -r -a parts <<<"$ip"
  for part in "${parts[@]}"; do
    [ "$part" -le 255 ] || return 1
  done
}

fingerprint() {
  ossl x509 -in "$1" -noout -fingerprint -sha256 | sed 's/^.*=//'
}

# Expiry of a certificate, in seconds since the epoch (BSD date on macOS, GNU date on Linux).
not_after_epoch() {
  local end
  end="$(ossl x509 -in "$1" -noout -enddate | sed 's/^notAfter=//')"
  LC_ALL=C date -u -j -f "%b %e %T %Y %Z" "$end" +%s 2>/dev/null ||
    LC_ALL=C date -u -d "$end" +%s
}

# Year-month of a time given in seconds since the epoch.
year_month() {
  date -u -r "$1" +%Y-%m 2>/dev/null || date -u -d "@$1" +%Y-%m
}

expiry_text() {
  ossl x509 -in "$1" -noout -enddate | sed 's/^notAfter=/到期：/'
}

cmd_init() {
  local ip="${1:-}"
  is_ipv4 "$ip" || die "用法：$0 init <服务器公网 IPv4，例如 203.0.113.7>"
  [ -e "$CA_DIR/ca.key" ] &&
    die "$CA_DIR/ca.key 已存在。重新签服务器证书用 issue；根证书快到期了用 rotate"

  mkdir -p "$CA_DIR"
  chmod 700 "$CA_DIR"
  start_work
  local tmp="$WORK"
  # The name says until when, so people can tell an old root from the new one on their devices.
  local until
  until="$(year_month $(($(date -u +%s) + ROOT_DAYS * 86400)))"

  cat >"$tmp/ca.cnf" <<EOF
[req]
distinguished_name = dn
prompt = no
[dn]
CN = Holdem Friends Root CA (until ${until})
O = Holdem Friends
[v3_ca]
basicConstraints = critical, CA:true, pathlen:0
keyUsage = critical, keyCertSign, cRLSign
# Only for websites (not code signing, mail, ...), and only for this IP: "invalid" is a reserved
# name, so no real domain is permitted either.
extendedKeyUsage = serverAuth
nameConstraints = critical, permitted;IP:$ip/255.255.255.255, permitted;DNS:invalid
subjectKeyIdentifier = hash
EOF

  echo "创建根证书私钥。接下来设置的口令用来保护它，请记在密码管理器里（每次签服务器证书都要用）。"
  # The key is used unencrypted only inside the private temp dir, removed on exit; the passphrase
  # is asked once (twice to confirm).
  new_ec_key "$tmp/ca.plain.key"
  encrypt_key "$tmp/ca.plain.key" "$CA_DIR/ca.key"
  ossl req -new -x509 "$DIGEST" -days "$ROOT_DAYS" -key "$tmp/ca.plain.key" \
    -config "$tmp/ca.cnf" -extensions v3_ca -out "$CA_DIR/ca.crt"
  echo "$ip" >"$CA_DIR/ip.txt"
  chmod 600 "$CA_DIR/ca.key"
  end_work

  echo
  echo "根证书已创建：$CA_DIR/ca.crt（${CURVE}，有效期 2 年，到 ${until}；只能用于 ${ip} 这个地址的网站）"
  echo "SHA-256 指纹：$(fingerprint "$CA_DIR/ca.crt")"
  echo
  echo "请备份整个 $CA_DIR 目录（例如存进密码管理器），不要放进代码仓库或服务器。"
}

# Signs a server certificate. $1 = "rotated" when the root is new, for the closing message.
cmd_issue() {
  [ -f "$CA_DIR/ca.key" ] || die "找不到 $CA_DIR/ca.key，请先运行 $0 init <IP>"
  local ip
  ip="$(cat "$CA_DIR/ip.txt")"
  local out="$CA_DIR/server"

  # A server certificate must not outlive the root that vouches for it: it ends a day before
  # (signing happens after the passphrase prompt, which may take a while).
  local left days
  left=$((($(not_after_epoch "$CA_DIR/ca.crt") - $(date -u +%s)) / 86400))
  [ "$left" -ge "$LEAF_DAYS_MIN" ] ||
    die "根证书只剩 ${left} 天就到期了，请用 $0 rotate 换一个新的根证书"
  days=$((left - 1 < LEAF_DAYS_MAX ? left - 1 : LEAF_DAYS_MAX))

  mkdir -p "$out"
  start_work
  local tmp="$WORK"

  cat >"$tmp/leaf.cnf" <<EOF
[v3_leaf]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = serverAuth
subjectAltName = IP:$ip
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
EOF

  echo "输入根证书私钥的口令："
  # shellcheck disable=SC2046
  ossl pkey -in "$CA_DIR/ca.key" $(pass_opt -passin) -out "$tmp/ca.plain.key" ||
    die "口令不对、ca.key 已损坏，或者当前的 openssl 解不开它（scrypt 加密的私钥要用 OpenSSL 3，不能用 macOS 自带的 LibreSSL；可以用 OPENSSL=... 指定）"
  new_ec_key "$tmp/server.key"
  ossl req -new -key "$tmp/server.key" -subj "/CN=Holdem server $ip/O=Holdem Friends" \
    -out "$tmp/server.csr"
  ossl x509 -req "$DIGEST" -days "$days" -in "$tmp/server.csr" \
    -CA "$CA_DIR/ca.crt" -CAkey "$tmp/ca.plain.key" \
    -set_serial "0x$(ossl rand -hex 15)" \
    -extfile "$tmp/leaf.cnf" -extensions v3_leaf -out "$tmp/server.crt"

  ossl verify -CAfile "$CA_DIR/ca.crt" "$tmp/server.crt" >/dev/null ||
    die "新证书没通过校验，没有覆盖旧文件"
  mv "$tmp/server.key" "$out/server.key"
  mv "$tmp/server.crt" "$out/server.crt"
  cp "$CA_DIR/ca.crt" "$out/ca.crt"
  chmod 600 "$out/server.key"
  chmod 644 "$out/server.crt" "$out/ca.crt"
  end_work

  echo
  echo "服务器证书已签好（${ip}，$(expiry_text "$out/server.crt")）："
  echo "  $out/server.key   私钥，只放服务器"
  echo "  $out/server.crt   服务器证书"
  echo "  $out/ca.crt       根证书（公开，供安装说明页下载）"
  echo
  echo "把这三个文件交给服务器，二选一："
  echo "  1) 仓库管理员在 GitHub 设置三个部署密钥，下次部署自动放到服务器："
  echo "       gh secret set TLS_SERVER_KEY < $out/server.key"
  echo "       gh secret set TLS_SERVER_CERT < $out/server.crt"
  echo "       gh secret set TLS_CA_CERT < $out/ca.crt"
  echo "  2) 有服务器登录权限的人直接复制到 /opt/texas-holdem/data/tls/ ，然后重启容器："
  echo "       scp $out/server.key $out/server.crt $out/ca.crt 用户@服务器:/opt/texas-holdem/data/tls/"
  echo
  if [ "${1:-}" = rotated ]; then
    echo "这是新的根证书：服务器换上以后，每个人要打开 http://${ip}:3000 按提示重新安装一次，旧的可以删掉。"
  else
    echo "根证书没变，大家设备上不用动。"
  fi
}

cmd_rotate() {
  [ -f "$CA_DIR/ca.crt" ] || die "找不到 $CA_DIR/ca.crt，第一次请用 $0 init <IP>"
  local ip="${1:-$(cat "$CA_DIR/ip.txt")}"
  is_ipv4 "$ip" || die "用法：$0 rotate [新的服务器公网 IPv4]"
  # The old root stays in the archive (still encrypted) until it expires, in case of a rollback.
  local archive
  archive="$CA_DIR/archive/$(date -u +%Y%m%d-%H%M%S)"
  mkdir -p "$archive"
  mv "$CA_DIR/ca.key" "$CA_DIR/ca.crt" "$CA_DIR/ip.txt" "$archive/"
  [ ! -d "$CA_DIR/server" ] || mv "$CA_DIR/server" "$archive/"
  echo "旧的根证书已移到 $archive"
  echo
  cmd_init "$ip"
  echo
  cmd_issue rotated
}

cmd_show() {
  [ -f "$CA_DIR/ca.crt" ] || die "找不到 $CA_DIR/ca.crt"
  echo "根证书：$CA_DIR/ca.crt"
  echo "  地址：$(cat "$CA_DIR/ip.txt" 2>/dev/null || echo '?')"
  echo "  SHA-256 指纹：$(fingerprint "$CA_DIR/ca.crt")"
  echo "  $(expiry_text "$CA_DIR/ca.crt")"
  if [ -f "$CA_DIR/server/server.crt" ]; then
    echo "服务器证书：$CA_DIR/server/server.crt"
    echo "  $(expiry_text "$CA_DIR/server/server.crt")"
  fi
}

case "${1:-}" in
  init) shift; cmd_init "$@" ;;
  issue) cmd_issue ;;
  rotate) shift; cmd_rotate "$@" ;;
  show) cmd_show ;;
  *)
    sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac

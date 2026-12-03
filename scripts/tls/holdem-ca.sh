#!/usr/bin/env bash
# Private certificate authority for serving the game over HTTPS on a bare IP (no domain).
#
#   scripts/tls/holdem-ca.sh init <server-ip>   create the root certificate (once; valid 20 years)
#   scripts/tls/holdem-ca.sh issue              sign a server certificate (every ~2 years)
#   scripts/tls/holdem-ca.sh show               fingerprint and expiry dates
#
# Every player installs and trusts ca.crt once. The server only ever gets server.key/server.crt
# (and the public ca.crt, for the install page): ca.key stays here, encrypted with a passphrase.
# Whoever has ca.key and the passphrase can mint certificates all those devices trust, so the
# root is limited to this one IP and to websites (nameConstraints + extendedKeyUsage below).
#
# Environment: HOLDEM_CA_DIR (default ~/holdem-ca), HOLDEM_CA_PASS (passphrase; asked otherwise),
# OPENSSL (default openssl).
set -euo pipefail

CA_DIR="${HOLDEM_CA_DIR:-$HOME/holdem-ca}"
OPENSSL="${OPENSSL:-openssl}"
ROOT_DAYS=7300 # 20 years: the certificate everyone installs
LEAF_DAYS=820  # Apple rejects server certificates valid for more than 825 days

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

cmd_init() {
  local ip="${1:-}"
  is_ipv4 "$ip" || die "用法：$0 init <服务器公网 IPv4，例如 203.0.113.7>"
  [ -e "$CA_DIR/ca.key" ] && die "$CA_DIR/ca.key 已存在。根证书只需要创建一次；要重新签服务器证书请用 issue"

  mkdir -p "$CA_DIR"
  chmod 700 "$CA_DIR"
  umask 077
  WORK="$(mktemp -d)"
  local tmp="$WORK"

  cat >"$tmp/ca.cnf" <<EOF
[req]
distinguished_name = dn
prompt = no
[dn]
CN = Holdem Friends Root CA ($ip)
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
  ossl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -pkeyopt ec_param_enc:named_curve -out "$tmp/ca.plain.key"
  # shellcheck disable=SC2046
  ossl pkey -in "$tmp/ca.plain.key" -aes-256-cbc $(pass_opt -passout) -out "$CA_DIR/ca.key"
  ossl req -new -x509 -sha256 -days "$ROOT_DAYS" -key "$tmp/ca.plain.key" \
    -config "$tmp/ca.cnf" -extensions v3_ca -out "$CA_DIR/ca.crt"
  echo "$ip" >"$CA_DIR/ip.txt"
  chmod 600 "$CA_DIR/ca.key"

  echo
  echo "根证书已创建：$CA_DIR/ca.crt（有效期 20 年，只能用于 $ip 这个地址的网站）"
  echo "SHA-256 指纹：$(fingerprint "$CA_DIR/ca.crt")"
  echo
  echo "请备份整个 $CA_DIR 目录（例如存进密码管理器），不要放进代码仓库或服务器。"
  echo "下一步：$0 issue"
}

cmd_issue() {
  [ -f "$CA_DIR/ca.key" ] || die "找不到 $CA_DIR/ca.key，请先运行 $0 init <IP>"
  local ip
  ip="$(cat "$CA_DIR/ip.txt")"
  local out="$CA_DIR/server"
  mkdir -p "$out"
  umask 077
  WORK="$(mktemp -d)"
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
    die "口令不对，或 ca.key 已损坏"
  ossl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -pkeyopt ec_param_enc:named_curve -out "$tmp/server.key"
  ossl req -new -key "$tmp/server.key" -subj "/CN=Holdem server $ip/O=Holdem Friends" \
    -out "$tmp/server.csr"
  ossl x509 -req -sha256 -days "$LEAF_DAYS" -in "$tmp/server.csr" \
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

  echo
  echo "服务器证书已签好（${ip}，$(ossl x509 -in "$out/server.crt" -noout -enddate | sed 's/^notAfter=/到期：/')）："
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
  echo "大家手机上的根证书不用动。"
}

cmd_show() {
  [ -f "$CA_DIR/ca.crt" ] || die "找不到 $CA_DIR/ca.crt"
  echo "根证书：$CA_DIR/ca.crt"
  echo "  地址：$(cat "$CA_DIR/ip.txt" 2>/dev/null || echo '?')"
  echo "  SHA-256 指纹：$(fingerprint "$CA_DIR/ca.crt")"
  echo "  $(ossl x509 -in "$CA_DIR/ca.crt" -noout -enddate | sed 's/^notAfter=/到期：/')"
  if [ -f "$CA_DIR/server/server.crt" ]; then
    echo "服务器证书：$CA_DIR/server/server.crt"
    echo "  $(ossl x509 -in "$CA_DIR/server/server.crt" -noout -enddate | sed 's/^notAfter=/到期：/')"
  fi
}

case "${1:-}" in
  init) shift; cmd_init "$@" ;;
  issue) cmd_issue ;;
  show) cmd_show ;;
  *)
    sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac

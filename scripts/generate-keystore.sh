#!/usr/bin/env bash
# ExirFarma v116.0 — Permanent Android Release Keystore Generator for GitHub Actions
# Run once on Linux/macOS/Git Bash, then add the 4 secrets to GitHub Repository Settings.
set -euo pipefail

KEYSTORE_FILE="exirfarma-release.keystore"
KEY_ALIAS="exirfarma"

if [ -f "$KEYSTORE_FILE" ]; then
  echo "Keystore $KEYSTORE_FILE already exists. Remove or rename it first if you want a new one."
  exit 1
fi

read -rsp "Enter Keystore Password (min 6 chars): " STORE_PASS; echo
read -rsp "Confirm Keystore Password: " STORE_PASS2; echo
if [ "$STORE_PASS" != "$STORE_PASS2" ] || [ ${#STORE_PASS} -lt 6 ]; then
  echo "Passwords do not match or are shorter than 6 characters."
  exit 1
fi

keytool -genkeypair -v \
  -keystore "$KEYSTORE_FILE" \
  -alias "$KEY_ALIAS" \
  -keyalg RSA -keysize 2048 -validity 10000 \
  -storepass "$STORE_PASS" -keypass "$STORE_PASS" \
  -dname "CN=ExirFarma, OU=Pharmacy ERP, O=Tamer Elgarhy, L=Marsa Matruh, C=EG"

echo ""
echo "=================================================================="
echo "  Add these 4 Secrets to GitHub -> Settings -> Secrets -> Actions:"
echo "=================================================================="
echo "  1) ANDROID_KEY_ALIAS    = $KEY_ALIAS"
echo "  2) ANDROID_KEYSTORE_PASS = (the password you entered)"
echo "  3) ANDROID_KEY_PASS     = (the same password)"
echo "  4) ANDROID_KEYSTORE_B64  = (copy full line below)"
echo "------------------------------------------------------------------"
base64 -w 0 "$KEYSTORE_FILE" 2>/dev/null || base64 "$KEYSTORE_FILE" | tr -d '\n'
echo ""
echo "------------------------------------------------------------------"
echo "KEEP $KEYSTORE_FILE IN A SAFE BACKUP — NEVER COMMIT IT TO GIT!"

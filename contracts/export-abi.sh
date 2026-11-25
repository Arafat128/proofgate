#!/usr/bin/env bash
# Regenerates ABI JSON used by web/ and server/ from the Foundry build.
set -euo pipefail
cd "$(dirname "$0")"
forge build >/dev/null
mkdir -p ../web/src/abi
jq '.abi' out/ProofGate.sol/ProofGate.json > ../web/src/abi/ProofGate.json
echo "wrote web/src/abi/ProofGate.json"

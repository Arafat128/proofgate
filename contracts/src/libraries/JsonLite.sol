// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Minimal reader for the flat JSON string Primus puts in `Attestation.data`,
/// e.g. `{"userId":"123","spotPnlRate":"0.12"}`.
/// It returns the first value for `"key":` — quoted strings (without unescaping) or bare tokens
/// (numbers / true / false). Not a general JSON parser: it never validates structure.
/// Safe here because `data` is signed by the attestor and any quote inside a string value is
/// escaped (`\"`), so a user-controlled value cannot spoof a `"key":` pattern.
library JsonLite {
    /// @return found whether the key exists; value its raw bytes ("" if empty or not found).
    function get(string memory json, string memory key) internal pure returns (bool found, bytes memory value) {
        bytes memory j = bytes(json);
        bytes memory needle = abi.encodePacked('"', key, '"');
        uint256 n = needle.length;
        if (j.length < n + 2) return (false, "");

        for (uint256 i = 0; i + n <= j.length; i++) {
            if (!_matchAt(j, needle, i)) continue;
            // the char before must not be a backslash (escaped quote inside another string)
            if (i > 0 && j[i - 1] == 0x5c) continue;
            uint256 p = i + n;
            p = _skipWs(j, p);
            if (p >= j.length || j[p] != 0x3a) continue; // ':'
            p = _skipWs(j, p + 1);
            if (p >= j.length) return (true, "");
            if (j[p] == 0x22) {
                // quoted string
                uint256 start = p + 1;
                uint256 q = start;
                while (q < j.length) {
                    if (j[q] == 0x5c) {
                        q += 2;
                        continue;
                    }
                    if (j[q] == 0x22) break;
                    q++;
                }
                if (q >= j.length) return (false, ""); // unterminated
                return (true, _slice(j, start, q));
            }
            // bare token up to , } ] or whitespace
            uint256 e = p;
            while (e < j.length) {
                bytes1 c = j[e];
                if (c == 0x2c || c == 0x7d || c == 0x5d || c == 0x20 || c == 0x0a || c == 0x0d || c == 0x09) break;
                e++;
            }
            return (true, _slice(j, p, e));
        }
        return (false, "");
    }

    function _matchAt(bytes memory h, bytes memory n, uint256 at) private pure returns (bool) {
        for (uint256 k = 0; k < n.length; k++) {
            if (h[at + k] != n[k]) return false;
        }
        return true;
    }

    function _skipWs(bytes memory j, uint256 p) private pure returns (uint256) {
        while (p < j.length && (j[p] == 0x20 || j[p] == 0x0a || j[p] == 0x0d || j[p] == 0x09)) p++;
        return p;
    }

    function _slice(bytes memory b, uint256 from, uint256 to) private pure returns (bytes memory out) {
        out = new bytes(to - from);
        for (uint256 i = 0; i < out.length; i++) {
            out[i] = b[from + i];
        }
    }
}

"""The key Rekordbox 6 and 7 use to encrypt master.db (SQLCipher).

Every install uses the same key. It is stored obfuscated, the way pyrekordbox
stores it; this deobfuscation is adapted from pyrekordbox (MIT License,
Copyright (c) 2022-2025 Dylan Jones). See THIRD_PARTY_NOTICES.md.
"""
from __future__ import annotations

import base64
import zlib

_BLOB = b"PN_Pq^*N>(JYe*u^8;Yg76HuZ<mR13S?=>)b9;DpoTXV(6ItkU`}8*m6tx_I{Solh_N#dfe{v="
_BLOB_KEY = b"657f48f84c437cc1"


def master_db_key() -> str:
    data = base64.b85decode(_BLOB)
    xored = bytes(b ^ _BLOB_KEY[i % len(_BLOB_KEY)] for i, b in enumerate(data))
    return zlib.decompress(xored).decode("utf-8")

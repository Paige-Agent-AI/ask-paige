import io

p = r"src\secrets.rs"
raw = io.open(p, encoding="utf-8", errors="replace", newline="").read()
nl = "\r\n" if "\r\n" in raw[:4000] else "\n"

anchor = "    pub fn clear_omniroute_key(&mut self) -> Result<(), String> {"
assert raw.count(anchor) == 1
i = raw.find(anchor)
j = raw.find("    }", i) + len("    }")
add = (nl + nl +
"    pub fn opencode_go_key(&self) -> Result<Option<String>, String> {" + nl +
"        match &self.opencode_go_key_protected {" + nl +
"            None => Ok(None)," + nl +
"            Some(b64) => {" + nl +
"                let cipher = base64_decode(b64)?;" + nl +
"                let plain = dpapi_unprotect(&cipher)?;" + nl +
'                let s = String::from_utf8(plain).map_err(|_| "stored key is not valid UTF-8".to_string())?;' + nl +
"                Ok(Some(s))" + nl +
"            }" + nl +
"        }" + nl +
"    }" + nl + nl +
"    pub fn set_opencode_go_key(&mut self, key: &str) -> Result<(), String> {" + nl +
"        let key = key.trim().to_string();" + nl +
"        if key.is_empty() {" + nl +
'            return Err("empty key".to_string());' + nl +
"        }" + nl +
"        let cipher = dpapi_protect(key.as_bytes())?;" + nl +
"        self.opencode_go_key_protected = Some(base64_encode(&cipher));" + nl +
"        self.save()" + nl +
"    }" + nl + nl +
"    pub fn clear_opencode_go_key(&mut self) -> Result<(), String> {" + nl +
"        self.opencode_go_key_protected = None;" + nl +
"        self.save()" + nl +
"    }" + nl + nl +
"    /// Sovereignty-gated PAIGE Auto participation for OpenCode Go (default off)." + nl +
"    pub fn set_opencode_go_in_auto(&mut self, enabled: bool) -> Result<(), String> {" + nl +
"        self.opencode_go_in_auto = enabled;" + nl +
"        self.save()" + nl +
"    }")
raw = raw[:j] + add + raw[j:]

# serialization test addition (field defaults + no-secret shape)
t = raw.find("    fn owner_config_shape_roundtrips()")
k = raw.find("    }", t)
extra = (nl +
'        assert!(!cfg.opencode_go_in_auto, "external auto participation defaults OFF");' + nl +
"        assert!(cfg.opencode_go_key_protected.is_none());")
raw = raw[:k] + extra + raw[k:]
io.open(p, "w", encoding="utf-8", newline="").write(raw)
print("secrets.rs: accessors + test additions")

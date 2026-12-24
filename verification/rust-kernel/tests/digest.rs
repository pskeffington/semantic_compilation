use serde_json::Value;
use sha2::{Digest, Sha256};

#[test]
fn digest_profile() {
    let vectors: Vec<Value> =
        serde_json::from_str(include_str!("../../../fixtures/jcs-v1.json")).unwrap();
    for v in vectors {
        let mut input: Value = serde_json::from_str(v["input"].as_str().unwrap()).unwrap();
        if v["package"] == true {
            input["integrity"]
                .as_object_mut()
                .unwrap()
                .remove("package_sha256")
                .unwrap();
        }
        let bytes = serde_json_canonicalizer::to_vec(&input).unwrap();
        assert_eq!(bytes, v["canonical"].as_str().unwrap().as_bytes());
        assert_eq!(format!("{:x}", Sha256::digest(bytes)), v["sha256"]);
    }
}

use jsonschema::Resource;
use serde_json::Value;

#[test]
fn atomic_task_contract_v1() {
    let common: Value =
        serde_json::from_str(include_str!("../../../schemas/common.schema.json")).unwrap();
    let task: Value =
        serde_json::from_str(include_str!("../../../schemas/atomic-task.schema.json")).unwrap();
    let cases: Value =
        serde_json::from_str(include_str!("../../../fixtures/atomic-task-v1.json")).unwrap();
    let validator = jsonschema::draft202012::options()
        .with_resource(
            "https://aqc.local/schemas/common.schema.json",
            Resource::from_contents(common).unwrap(),
        )
        .build(&task)
        .unwrap();
    let base = &cases["task"];
    assert!(validator.is_valid(base));
    for path in cases["required"].as_array().unwrap() {
        let mut candidate = base.clone();
        candidate
            .as_object_mut()
            .unwrap()
            .remove(path.as_str().unwrap())
            .unwrap();
        assert!(!validator.is_valid(&candidate), "missing {path}");
    }
    for case in cases["cases"].as_array().unwrap() {
        let mut candidate = base.clone();
        let target = candidate
            .pointer_mut(case["parent"].as_str().unwrap())
            .unwrap()
            .as_object_mut()
            .unwrap();
        let key = case["key"].as_str().unwrap();
        if let Some(value) = case.get("value") {
            target.insert(key.to_owned(), value.clone());
        } else {
            target.remove(key).unwrap();
        }
        assert_eq!(
            validator.is_valid(&candidate),
            case["valid"].as_bool().unwrap(),
            "{case}"
        );
    }
}

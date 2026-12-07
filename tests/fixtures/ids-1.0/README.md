# Official IDS 1.0 validation schemas

The files in this directory are unchanged snapshots of the official published
buildingSMART IDS 1.0 schema and its W3C XML Schema dependencies. Exact source
URLs, byte lengths and SHA-256 hashes are recorded in `sources.json`. The audit
script verifies these hashes before loading the schemas with local-only URI
resolution. No runtime download or external entity resolution is required.

`ids.xsd` was retrieved from the published `buildingSMART/Standards-builds`
`IDS/1.0` directory; its `version` is `1.0.0`. Attribution: buildingSMART
International Ltd. The supplied `LICENSE` states CC BY-ND 4.0. The schema bytes
have not been modified. W3C dependency files retain their own copyright and
license notices in their original contents.

The audit uses Python XMLSchema 4.3.2 because libxml2 rejects the official
XMLSchema-instance namespace declaration during schema construction. This is a
validator compatibility choice; the published schema is not patched to make it
pass. XSD validity is not a blanket IDS semantic audit or proof of IFC model
conformance.

# Official buildingSMART BCF 2.1 XML schemas

The four `.xsd` files in this directory are copied **without modification** from
buildingSMART International's BCF-XML `release_2_1` branch at commit
`92fdcf4bfaa8f0576e7562730f341fc7781e2065`:

https://github.com/buildingSMART/BCF-XML/tree/92fdcf4bfaa8f0576e7562730f341fc7781e2065/Schemas

They are included for offline independent validation by `lxml.etree.XMLSchema`.
The validator checks the pinned SHA-256 of each schema before use. These are
the original 2.1 schemas; no BCF 3.0 rules or local patches are substituted.

| File | SHA-256 |
| --- | --- |
| markup.xsd | 15e9af22065870d93ad45431147748adc5b32ef830d6dfe7b4eb10cf5e6c4441 |
| visinfo.xsd | ab11687511d9595fc136bcec57b4f640f0e8364d913f9b54c8dc267a13c6f247 |
| version.xsd | bb1d108e349423fef4a69ecc1648797e7e73a18ee994bcdf98f978a6a3adf899 |
| project.xsd | a1b45e394cadf076209f22ec9f2225039932f580a50cd898c14c4cb9b1c9d5d2 |

Copyright buildingSMART International Ltd. BCF is licensed under Creative Commons
Attribution-NoDerivatives 4.0 International:
https://creativecommons.org/licenses/by-nd/4.0/

The accompanying `LICENSE` is the unmodified notice published by buildingSMART at
https://github.com/buildingSMART/BCF-XML/blob/release_3_0/LICENSE ; the older pinned
2.1 commit has no root license file. The standard's license is also stated at
https://github.com/buildingSMART/technical.buildingsmart.org/blob/main/BIM-Collaboration-Format-(BCF).md .

Passing these schemas verifies XML structure. Actual GUID references, camera
vectors, ZIP integrity and supported import behavior are checked separately;
third-party application acceptance is not implied.

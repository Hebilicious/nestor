# AcidCat Root

`@nestor/acidcat` is the sole composition root that imports domain packages (`@nestor/nestor`) and exposes typed AcidCat handles, capability metadata, and `acidcat.catalog.json` generation.

Run `moon run acidcat:catalog` to regenerate the canonical catalog after changing capability schemas or audiences, and `moon run acidcat:catalog-check` to verify strict conformance.

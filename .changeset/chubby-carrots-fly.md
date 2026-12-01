---
"@platforma-open/milaboratories.redefine-clonotypes.workflow": minor
"@platforma-open/milaboratories.redefine-clonotypes": minor
"@platforma-open/milaboratories.redefine-clonotypes.model": minor
"@platforma-open/milaboratories.redefine-clonotypes.kind": minor
"@platforma-open/milaboratories.redefine-clonotypes.test": minor
"@platforma-open/milaboratories.redefine-clonotypes.ui": minor
---

- **VDJ dataset** now also offers subsets of each run. With a subset, only its chain (bulk) or receptor (single-cell) is redefined, and only the subset's clonotypes; abundance fractions are relative to the subset.
- Results already computed are reused: changing only **Keep top clonotypes** no longer redoes the grouping, and a second block with the same settings, or the same data in another project, reuses the existing results.

Updating will require re-running the block once.

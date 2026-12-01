# @platforma-open/milaboratories.redefine-clonotypes.kind

## 1.2.0

### Minor Changes

- 53228af: - **VDJ dataset** now also offers subsets of each run. With a subset, only its chain (bulk) or receptor (single-cell) is redefined, and only the subset's clonotypes; abundance fractions are relative to the subset.

  - Results already computed are reused: changing only **Keep top clonotypes** no longer redoes the grouping, and a second block with the same settings, or the same data in another project, reuses the existing results.

  Updating will require re-running the block once.

## 1.1.1

### Patch Changes

- 3ffbde9: Bump the kind version. A comment in the kind source changed without a version bump. The registry keeps a published kind version immutable by source hash, so republishing 1.1.0 with different content failed and blocked the block release.

## 1.1.0

### Minor Changes

- adc1f4a: Add an optional "Keep top clonotypes" setting: keep only the N redefined clonotypes with the highest total abundance, ranked by the primary abundance column summed across samples. The cut runs on the merged keys, so the retained count is exactly N whenever that many redefined clonotypes exist. Abundance fractions stay relative to the whole sample rather than to the retained subset, and the results panel reports the retained count whenever the cut removed anything. Leaving the field empty keeps every clonotype, so existing projects are unaffected.

## 1.0.1

### Patch Changes

- 50066d5: Bump the kind version. The previous release widened the kind's column-id check without bumping it, and the registry refuses that: a kind version's content is immutable, so publishing 1.0.0 with a different `sourceHash` hard-fails and takes the whole block publish with it.

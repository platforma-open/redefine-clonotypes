import type { BlockParams } from "@platforma-open/milaboratories.redefine-clonotypes.kind";
import type { BlockData } from "./types";

/**
 * Inverse of the kind's init-params contract: every field a user sets by hand.
 * `subtitleLabel` is result-pool text from the source project, so it is never
 * templated.
 */
export function templateParams(data: BlockData): BlockParams {
  return {
    inputRef: data.inputRef,
    filterRef: data.filterRef,
    selectedChainRefs: data.selectedChainRefs,
    clonotypeDefinition: data.clonotypeDefinition,
    numberingScheme: data.numberingScheme,
    topClonotypes: data.topClonotypes,
    customBlockLabel: data.customBlockLabel,
    mem: data.mem,
    cpu: data.cpu,
  };
}

/**
 * Puts the params onto `data`. `templateParams` emits every field the params
 * describe, so each one is written whole: an absent field gets the block's
 * default. The fields are plain values and references with nothing per item to
 * keep, so lists are taken from the params as they are.
 *
 * `subtitleLabel` is the only field the params do not describe. It names the
 * chosen definition columns, so it is kept while the definition stays the same
 * and cleared when it changes; the UI fills it again from the result pool.
 */
export function applyParams(data: BlockData, params: BlockParams): BlockData {
  const clonotypeDefinition = params.clonotypeDefinition ?? [];
  const sameDefinition =
    clonotypeDefinition.length === data.clonotypeDefinition.length &&
    clonotypeDefinition.every((id, i) => id === data.clonotypeDefinition[i]);
  return {
    ...data,
    customBlockLabel: params.customBlockLabel ?? "",
    subtitleLabel: sameDefinition ? data.subtitleLabel : "",
    inputRef: params.inputRef,
    filterRef: params.filterRef,
    selectedChainRefs: params.selectedChainRefs ?? [],
    clonotypeDefinition,
    numberingScheme: params.numberingScheme,
    topClonotypes: params.topClonotypes,
    mem: params.mem,
    cpu: params.cpu,
  };
}

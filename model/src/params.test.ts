import type { BlockParams } from "@platforma-open/milaboratories.redefine-clonotypes.kind";
import type { ColumnUniversalId } from "@platforma-sdk/model";
import { createPlRef } from "@platforma-sdk/model";
import { describe, expect, test } from "vitest";
import { blockDataModel } from "./dataModel";
import { applyParams, templateParams } from "./params";
import type { BlockData } from "./types";

const defaults = (): BlockData => blockDataModel.getDefaultData().data;

/** Params as the block receives them: they cross a JSON boundary, which drops undefined keys. */
const viaJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Definition columns as the block stores them: anchored keys from the result pool. */
const column = (name: string) =>
  JSON.stringify({ name, axes: [{ anchor: "main", idx: 0 }] }) as ColumnUniversalId;

const cdr3Aa = column("pl7.app/vdj/sequence/CDR3/aa");
const vGene = column("pl7.app/vdj/geneHit/V");

/** Every field the user can set, plus the subtitle the UI derived from the definition. */
function filled(): BlockData {
  return {
    customBlockLabel: "CDR3 + V",
    subtitleLabel: "CDR3 aa-V gene",
    inputRef: createPlRef("clonotyping", "pl7.app/vdj/clonotypingRun"),
    filterRef: createPlRef("subset", "pl7.app/vdj/subset"),
    selectedChainRefs: [
      createPlRef("clonotyping", "pl7.app/vdj/chain/IGHeavy"),
      createPlRef("clonotyping", "pl7.app/vdj/chain/IGLight"),
    ],
    clonotypeDefinition: [cdr3Aa, vGene],
    numberingScheme: "kabat",
    topClonotypes: 100,
    mem: 32,
    cpu: 8,
  };
}

/** Params that set everything, different from `filled()` in every field. */
function otherParams(): BlockParams {
  return {
    inputRef: createPlRef("clonotyping2", "pl7.app/vdj/clonotypingRun"),
    selectedChainRefs: [createPlRef("clonotyping2", "pl7.app/vdj/chain/TRB")],
    clonotypeDefinition: [vGene],
    numberingScheme: "imgt",
    topClonotypes: 10,
    customBlockLabel: "V only",
    mem: 64,
    cpu: 16,
  };
}

const datas: [string, () => BlockData][] = [
  ["defaults", defaults],
  ["filled", filled],
];

const paramsCases: [string, () => BlockParams][] = [
  ["empty", () => ({})],
  ["from filled data", () => templateParams(filled())],
  ["other", otherParams],
];

describe("templateParams(applyParams(d, p)) equals templateParams(applyParams(defaults, p))", () => {
  for (const [dataName, data] of datas) {
    for (const [paramsName, params] of paramsCases) {
      test(`${dataName} data, ${paramsName} params`, () => {
        const p = viaJson(params());
        expect(viaJson(templateParams(applyParams(data(), p)))).toEqual(
          viaJson(templateParams(applyParams(defaults(), p))),
        );
      });
    }
  }
});

describe("applyParams(d, templateParams(d)) equals d", () => {
  for (const [dataName, data] of datas) {
    test(`${dataName} data`, () => {
      const d = data();
      expect(applyParams(d, viaJson(templateParams(d)))).toEqual(d);
    });
  }

  test("filled data with the optional settings unset", () => {
    const { numberingScheme: _n, topClonotypes: _t, mem: _m, cpu: _c, ...d } = filled();
    expect(applyParams(d, viaJson(templateParams(d)))).toEqual(d);
  });
});

describe("applyParams", () => {
  test("from defaults equals what init used to build from the same params", () => {
    // The data `init(params)` built before applyParams took that role.
    const oldInit = (params: BlockParams): BlockData => ({
      customBlockLabel: params.customBlockLabel ?? "",
      subtitleLabel: "",
      inputRef: params.inputRef,
      filterRef: params.filterRef,
      selectedChainRefs: params.selectedChainRefs ?? [],
      clonotypeDefinition: params.clonotypeDefinition ?? [],
      numberingScheme: params.numberingScheme,
      topClonotypes: params.topClonotypes,
      mem: params.mem,
      cpu: params.cpu,
    });
    for (const [, params] of paramsCases) {
      const p = viaJson(params());
      expect(viaJson(applyParams(defaults(), p))).toEqual(viaJson(oldInit(p)));
    }
  });

  test("params are whole: an absent field is unset, not kept", () => {
    const result = applyParams(filled(), viaJson({ inputRef: filled().inputRef }));
    expect(result).toEqual({
      ...defaults(),
      inputRef: filled().inputRef,
      subtitleLabel: "",
    });
    expect(result.filterRef).toBeUndefined();
    expect(result.numberingScheme).toBeUndefined();
  });

  test("keeps the subtitle while the definition stays the same", () => {
    const params = viaJson({ ...templateParams(filled()), customBlockLabel: "renamed" });
    expect(applyParams(filled(), params).subtitleLabel).toBe("CDR3 aa-V gene");
  });

  test("clears the subtitle when the definition changes", () => {
    const params = viaJson({ ...templateParams(filled()), clonotypeDefinition: [vGene, cdr3Aa] });
    const result = applyParams(filled(), params);
    expect(result.clonotypeDefinition).toEqual([vGene, cdr3Aa]);
    expect(result.subtitleLabel).toBe("");
  });

  test("writes every field the params set", () => {
    const p = viaJson(otherParams());
    expect(templateParams(applyParams(filled(), p))).toEqual({ ...p, filterRef: undefined });
  });
});

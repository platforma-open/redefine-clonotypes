import strings from "@milaboratories/strings";
import { kind } from "@platforma-open/milaboratories.redefine-clonotypes.kind";
import type {
  AxisSpec,
  DatasetOption,
  InferOutputsType,
  PlRef,
  PObjectSpec,
  TreeNodeAccessor,
} from "@platforma-sdk/model";
import {
  BlockModelV3,
  buildDatasetOptions,
  createGlobalPObjectId,
  deriveDistinctLabels,
  isPColumnSpec,
} from "@platforma-sdk/model";
import { blockDataModel } from "./dataModel";
import { defaultSubtitle, labelFromParams } from "./label";
import type { BlockArgs } from "./types";

/** synthetic-repertoire-profiler keys its variants on pl7.app/variantKey and scopes
 *  the axis to its run with pl7.app/repertoire/extractionRunId. Each level it exports
 *  (nt, aa) is a dataset of its own, with no chains. */
function isProfilerVariantAxis(axis: AxisSpec | undefined): boolean {
  return (
    axis?.name === "pl7.app/variantKey" &&
    axis.domain?.["pl7.app/repertoire/extractionRunId"] !== undefined
  );
}

/** Parses the numbering_stats.tsv produced by the anarci-numbering software.
 *  Returns how many clonotypes existed vs how many ANARCI could number,
 *  plus sample AA sequences from unnumbered clonotypes for debugging. */
function parseNumberingStats(tsv: string | undefined):
  | {
      total: number;
      numbered: number;
      unnumberedSamples: string[];
    }
  | undefined {
  if (!tsv) return undefined;

  // TSV has exactly 2 lines: header + one data row
  const lines = tsv.trim().split("\n");
  if (lines.length !== 2) return undefined;
  const headers = lines[0].split("\t");
  const values = lines[1].split("\t");

  const totalIdx = headers.indexOf("totalClonotypes");
  if (totalIdx === -1) return undefined;
  const total = parseInt(values[totalIdx], 10);
  if (Number.isNaN(total)) return undefined;

  // ANARCI reports H and KL chains separately; take the relevant one
  const hIdx = headers.indexOf("numberedH");
  const klIdx = headers.indexOf("numberedKL");
  const numberedH = hIdx !== -1 ? parseInt(values[hIdx], 10) || 0 : 0;
  const numberedKL = klIdx !== -1 ? parseInt(values[klIdx], 10) || 0 : 0;

  // Sample AA sequences from clonotypes ANARCI could not number (format: "key|chain|sequence")
  const samplesIdx = headers.indexOf("unnumberedSamples");
  const samplesRaw = samplesIdx !== -1 ? (values[samplesIdx] ?? "") : "";
  const unnumberedSamples = samplesRaw
    ? samplesRaw.split(";").filter((s) => s !== "" && s !== '""')
    : [];

  return { total, numbered: Math.max(numberedH, numberedKL), unnumberedSamples };
}

// Key axes of the chain (bulk) and receptor (single-cell) datasets whose subsets this block accepts.
const DATASET_KEY_AXES: ReadonlySet<string> = new Set([
  "pl7.app/vdj/clonotypeKey",
  "pl7.app/vdj/scClonotypeKey",
]);

/** Same axis name and domain: the workflow's test for the subset's chain (process.tpl.tengo). */
function isSameKeyAxis(a: AxisSpec, b: AxisSpec): boolean {
  const da = a.domain ?? {};
  const db = b.domain ?? {};
  const keys = Object.keys(da);
  return (
    a.name === b.name &&
    keys.length === Object.keys(db).length &&
    keys.every((k) => da[k] === db[k])
  );
}

/** On CDR3 numbering the ANARCI fields are Null, or errored in older runs; a Null log never settles. */
function isCdr3Numbering(outputs: TreeNodeAccessor | undefined, chainIdx: number): boolean {
  return (
    outputs
      ?.resolve({
        field: `numberingMethod_${chainIdx}`,
        assertFieldType: "Input",
        allowPermanentAbsence: true,
      })
      ?.getDataAsJson() === "cdr3"
  );
}

export type { BlockArgs, BlockData, LegacyBlockArgs } from "./types";
export { blockDataModel } from "./dataModel";

export const platforma = BlockModelV3.create({ dataModel: blockDataModel, kind })

  // The run gate. Throwing surfaces the reason in the UI, which a disabled Run
  // button would not. There is no `.prerunArgs`: the block has no prerun
  // template, so nothing gated here depends on a prerun output.
  .args<BlockArgs>((data): BlockArgs => {
    if (data.inputRef === undefined) throw new Error("Input dataset is required");
    if (data.selectedChainRefs.length === 0) throw new Error("Select at least one chain");
    if (data.clonotypeDefinition.length === 0) throw new Error("Clonotype definition is required");
    if (
      data.topClonotypes !== undefined &&
      (!Number.isInteger(data.topClonotypes) || data.topClonotypes < 2)
    )
      throw new Error("Number of top clonotypes must be 2 or more");
    const { subtitleLabel: _, filterRef, ...rest } = data;
    return {
      ...rest,
      paramsLabel: labelFromParams(data),
      ...(filterRef !== undefined && {
        inputFilter: createGlobalPObjectId(filterRef.blockId, filterRef.name),
      }),
    };
  })

  // Inverse of the kind's init-params contract: every field a user sets by
  // hand. `subtitleLabel` is result-pool text from the source project, so it is
  // never templated.
  .templateParams((data) => ({
    inputRef: data.inputRef,
    filterRef: data.filterRef,
    selectedChainRefs: data.selectedChainRefs,
    clonotypeDefinition: data.clonotypeDefinition,
    numberingScheme: data.numberingScheme,
    topClonotypes: data.topClonotypes,
    customBlockLabel: data.customBlockLabel,
    mem: data.mem,
    cpu: data.cpu,
  }))

  .output("inputOptions", (ctx): DatasetOption[] => {
    // Discover clonotyping runs by finding anchor columns with clonotypingRunId.
    const options =
      ctx.resultPool.getOptions(
        [
          {
            axes: [{ name: "pl7.app/sampleId" }, { name: "pl7.app/vdj/clonotypeKey" }],
            annotations: { "pl7.app/isAnchor": "true" },
          },
          {
            axes: [{ name: "pl7.app/sampleId" }, { name: "pl7.app/vdj/scClonotypeKey" }],
            annotations: { "pl7.app/isAnchor": "true" },
          },
          {
            axes: [{ name: "pl7.app/sampleId" }, { name: "pl7.app/variantKey" }],
            annotations: { "pl7.app/isAnchor": "true" },
          },
        ],
        {
          label: {
            includeNativeLabel: false,
            forceTraceElements: ["milaboratories.samples-and-data/dataset"],
          },
        },
      ) ?? [];

    // Strip chain/receptor suffix from labels — chain selection is handled by a separate dropdown.
    // Bulk exports: "IG Heavy", "IG Light", etc. Single-cell exports: "IG", "TCRAB", "TCRGD".
    const chainSuffix =
      / \/ (?:IG Heavy|IG Light|TCR Alpha|TCR Beta|TCR Gamma|TCR Delta|IG|TCRAB|TCRGD)$/;

    // Block trace types whose label can disambiguate runs from the same dataset
    const blockTraceTypes = new Set([
      "milaboratories.mixcr-clonotyping",
      "milaboratories.mixcr-amplicon-alignment",
      "milaboratories.mixcr-scfv-clonotyping",
      "milaboratories.importVDJ",
      "milaboratories.synthetic-repertoire-profiler",
    ]);

    const seenRunIds = new Set<string>();
    const deduplicated = options
      .filter((opt) => {
        const keyAxis = ctx.resultPool.getPColumnSpecByRef(opt.ref)?.axesSpec[1];
        if (keyAxis?.domain?.["pl7.app/redefined-by"] !== undefined) return false;
        // Profiler data: only the aa level is offered, as a dataset of its own.
        if (isProfilerVariantAxis(keyAxis))
          return keyAxis?.domain?.["pl7.app/alphabet"] === "aminoacid";
        if (keyAxis?.name === "pl7.app/variantKey") return false;
        const runId = keyAxis?.domain?.["pl7.app/vdj/clonotypingRunId"];
        if (!runId || seenRunIds.has(runId)) return false;
        seenRunIds.add(runId);
        return true;
      })
      .map((opt) => {
        // Strip chain/receptor suffix from labels
        const label = opt.label.replace(chainSuffix, "");
        // Parse block label from trace for disambiguation when needed
        const spec = ctx.resultPool.getPColumnSpecByRef(opt.ref);
        const traceStr = spec?.annotations?.["pl7.app/trace"];
        let blockLabel: string | undefined;
        if (traceStr) {
          try {
            const trace = JSON.parse(traceStr) as { type: string; label: string }[];
            blockLabel = trace.find((t) => blockTraceTypes.has(t.type))?.label;
          } catch {
            /* ignore */
          }
        }
        return { ...opt, label, blockLabel };
      });

    // If any labels collide after stripping, append the block label to disambiguate
    const labelCounts = new Map<string, number>();
    for (const opt of deduplicated) {
      labelCounts.set(opt.label, (labelCounts.get(opt.label) ?? 0) + 1);
    }

    const runs = deduplicated.map(({ blockLabel, ...opt }) => {
      if ((labelCounts.get(opt.label) ?? 0) > 1 && blockLabel) {
        return { ...opt, label: `${opt.label} / ${blockLabel}` };
      }
      return opt;
    });

    // Subsets of every chain or receptor dataset, listed under their run. A subset applies to
    // its own chain only.
    const runIdOf = (ref: PlRef) =>
      ctx.resultPool.getPColumnSpecByRef(ref)?.axesSpec[1]?.domain?.[
        "pl7.app/vdj/clonotypingRunId"
      ];
    const datasets =
      buildDatasetOptions(ctx, {
        primary: (spec) =>
          isPColumnSpec(spec) &&
          spec.annotations?.["pl7.app/isAnchor"] === "true" &&
          spec.axesSpec.length === 2 &&
          spec.axesSpec[0].name === "pl7.app/sampleId" &&
          DATASET_KEY_AXES.has(spec.axesSpec[1].name) &&
          spec.axesSpec[1].domain?.["pl7.app/redefined-by"] === undefined,
        // Only subsets keyed by the clonotype axis alone
        filter: (spec) =>
          isPColumnSpec(spec) &&
          spec.axesSpec.length === 1 &&
          DATASET_KEY_AXES.has(spec.axesSpec[0].name),
        requireEnrichments: false,
      }) ?? [];

    return runs.map((primary): DatasetOption => {
      const runId = runIdOf(primary.ref);
      const runDatasets = datasets.filter((d) => runIdOf(d.primary.ref) === runId);
      const filters = runDatasets.flatMap((d) => d.filters ?? []);
      if (filters.length === 0) return { primary };
      // Labelled together with the run's datasets, as the SDK does per dataset, so that
      // same-named subsets of different chains get the chain in their label.
      const specs = [...filters, ...runDatasets.map((d) => d.primary)].map((o) =>
        ctx.resultPool.getPColumnSpecByRef(o.ref),
      );
      if (specs.some((s) => s === undefined)) return { primary, filters };
      const labels = deriveDistinctLabels(specs as PObjectSpec[], {
        formatters: { native: () => undefined },
      });
      return { primary, filters: filters.map((f, i) => ({ ...f, label: labels[i] })) };
    });
  })

  .output("chainOptions", (ctx) => {
    const run = ctx.data.inputRef;
    if (run === undefined) return undefined;

    // Extract clonotypingRunId from the selected anchor column's clonotypeKey axis
    const runSpec = ctx.resultPool.getPColumnSpecByRef(run);
    if (!runSpec) return undefined;

    // A profiler level has no chains: the dataset is its own single "chain".
    const keyAxis = runSpec.axesSpec[1];
    if (isProfilerVariantAxis(keyAxis)) {
      const isAa = keyAxis.domain?.["pl7.app/alphabet"] === "aminoacid";
      return [{ value: run, label: isAa ? "AA Variants" : "NT Variants" }];
    }

    const runId = runSpec.axesSpec[1]?.domain?.["pl7.app/vdj/clonotypingRunId"];
    if (!runId) return undefined;

    // A subset is keyed by the clonotype axis of the chain (bulk) or receptor (single-cell) it
    // was made on: only that chain is offered.
    const filterRef = ctx.data.filterRef;
    const subsetAxis =
      filterRef === undefined
        ? undefined
        : ctx.resultPool.getPColumnSpecByRef(filterRef)?.axesSpec[0];
    if (filterRef !== undefined && subsetAxis === undefined) return undefined;

    // Find all chain/isotype tables associated with this run
    return ctx.resultPool
      .getOptions(
        [
          {
            axes: [
              { name: "pl7.app/sampleId" },
              {
                name: "pl7.app/vdj/clonotypeKey",
                domain: { "pl7.app/vdj/clonotypingRunId": runId },
              },
            ],
            annotations: { "pl7.app/isAnchor": "true" },
          },
          {
            axes: [
              { name: "pl7.app/sampleId" },
              {
                name: "pl7.app/vdj/scClonotypeKey",
                domain: { "pl7.app/vdj/clonotypingRunId": runId },
              },
            ],
            annotations: { "pl7.app/isAnchor": "true" },
          },
        ],
        {
          label: { includeNativeLabel: false },
        },
      )
      .filter((opt) => {
        // Exclude chains already redefined by this or another redefine-clonotypes block
        const keyAxis = ctx.resultPool.getPColumnSpecByRef(opt.ref)?.axesSpec[1];
        if (keyAxis?.domain?.["pl7.app/redefined-by"] !== undefined) return false;
        // With a subset, only the chain it was made on
        return (
          subsetAxis === undefined || (keyAxis !== undefined && isSameKeyAxis(keyAxis, subsetAxis))
        );
      })
      .map((opt) => ({ value: opt.ref, label: opt.label }));
  })

  .output("clonotypeDefinitionOptions", (ctx) => {
    // Use the first selected chain as reference for options
    const anchor = ctx.data.selectedChainRefs[0];
    if (anchor === undefined) return undefined;

    const keyAxis = ctx.resultPool.getPColumnSpecByRef(anchor)?.axesSpec[1];

    // Profiler data: every sequence on the variant axis, i.e. the whole variant
    // and each region subsequence. Each carries its own pl7.app/feature, so the
    // picked option resolves to one column.
    if (isProfilerVariantAxis(keyAxis)) {
      return ctx.resultPool.getCanonicalOptions({ main: anchor }, [
        { axes: [{ anchor: "main", idx: 1 }], name: "pl7.app/sequence" },
      ]);
    }

    const isSingleCell = keyAxis?.name === "pl7.app/vdj/scClonotypeKey";

    const sequenceDomain: Record<string, string> = {};
    if (isSingleCell) {
      sequenceDomain["pl7.app/vdj/scClonotypeChain/index"] = "primary";
    }

    const options = ctx.resultPool.getCanonicalOptions({ main: anchor }, [
      {
        axes: [{ anchor: "main", idx: 1 }],
        name: "pl7.app/vdj/sequence",
        domain: sequenceDomain,
      },
      {
        axes: [{ anchor: "main", idx: 1 }],
        name: "pl7.app/vdj/geneHit",
      },
    ]);

    if (!isSingleCell || !options) return options;

    // For single-cell: keep only chain A options (chain B equivalents are auto-included
    // by the workflow) and strip the chain name prefix from labels so they are stable
    // across receptor types (e.g., "Heavy CDR3 aa Primary" → "CDR3 aa Primary")
    const chainNamePattern = /^(?:Heavy|Light|Alpha|Beta|Gamma|Delta)\s+/;
    return options
      .filter((opt) => {
        const id = JSON.parse(opt.value as string) as { domain?: Record<string, string> };
        return id.domain?.["pl7.app/vdj/scClonotypeChain"] === "A";
      })
      .map((opt) => ({
        ...opt,
        label: opt.label.replace(chainNamePattern, ""),
      }));
  })

  .output(
    "numberingAvailable",
    (ctx) => {
      const anchor = ctx.data.selectedChainRefs[0];
      if (anchor === undefined) return false;

      const anchorSpec = ctx.resultPool.getPColumnSpecByRef(anchor);
      if (!anchorSpec) return false;

      // Detect single-cell input
      const isSingleCell = anchorSpec.axesSpec[1].name === "pl7.app/vdj/scClonotypeKey";

      const isChain = (
        col: {
          spec: {
            domain?: Record<string, string>;
            axesSpec?: { domain?: Record<string, string> }[];
          };
        },
        scChain: string,
        bulkChain: string,
      ) => {
        if (isSingleCell) {
          return (
            col.spec.axesSpec?.[0]?.domain?.["pl7.app/vdj/receptor"] === "IG" &&
            col.spec.domain?.["pl7.app/vdj/scClonotypeChain/index"] === "primary" &&
            col.spec.domain?.["pl7.app/vdj/scClonotypeChain"] === scChain
          );
        }
        // @TODO: Remove spec.domain check if no block generates it (also from workflow)
        return (
          col.spec.domain?.["pl7.app/vdj/chain"] === bulkChain ||
          col.spec.axesSpec?.some((axis) => axis.domain?.["pl7.app/vdj/chain"] === bulkChain)
        );
      };

      const hasRequiredChains = (
        columns: {
          spec: {
            domain?: Record<string, string>;
            axesSpec?: { domain?: Record<string, string> }[];
          };
        }[],
      ) => {
        const hasHeavy = columns.some((col) => isChain(col, "A", "IGHeavy"));
        const hasLight = columns.some((col) => isChain(col, "B", "IGLight"));
        return isSingleCell ? hasHeavy && hasLight : hasHeavy || hasLight;
      };

      // Detect scFv mode: individual chain sequences are not marked as
      // assembling features / main sequences, so filters must be relaxed.
      const scFvCols = ctx.resultPool.getAnchoredPColumns(
        { main: anchor },
        [{ axes: [{ anchor: "main", idx: 1 }], name: "pl7.app/vdj/scFv-sequence" }],
        { ignoreMissingDomains: true },
      );
      const isScFv = (scFvCols ?? []).length > 0;

      // VDJRegion path: AA sequences
      const vdjRegionAa = ctx.resultPool.getAnchoredPColumns(
        { main: anchor },
        [
          {
            axes: [{ anchor: "main", idx: 1 }],
            name: "pl7.app/vdj/sequence",
            domain: {
              "pl7.app/vdj/feature": "VDJRegion",
              "pl7.app/alphabet": "aminoacid",
            },
          },
          {
            axes: [{ anchor: "main", idx: 1 }],
            name: "pl7.app/vdj/sequence",
            domain: {
              "pl7.app/vdj/feature": "VDJRegionInFrame",
              "pl7.app/alphabet": "aminoacid",
            },
          },
        ],
        { ignoreMissingDomains: true },
      );

      // Select valid VDJRegion/VDJRegionInFrame AA columns for numbering
      const vdjCandidates = isScFv
        ? (vdjRegionAa ?? [])
        : (vdjRegionAa ?? []).filter(
            (col) => col.spec.annotations?.["pl7.app/vdj/isAssemblingFeature"] === "true",
          );
      // If the selected columns cover the required chains allow numbering with ANARCI
      if (hasRequiredChains(vdjCandidates)) return true;

      // CDR3 fallback: AA sequences
      const cdr3Aa = ctx.resultPool.getAnchoredPColumns(
        { main: anchor },
        [
          {
            axes: [{ anchor: "main", idx: 1 }],
            name: "pl7.app/vdj/sequence",
            domain: {
              "pl7.app/vdj/feature": "CDR3",
              "pl7.app/alphabet": "aminoacid",
            },
          },
        ],
        { ignoreMissingDomains: true },
      );

      // Select valid CDR3 AA columns for numbering
      const cdr3Candidates = isScFv
        ? (cdr3Aa ?? [])
        : (cdr3Aa ?? []).filter(
            (col) => col.spec.annotations?.["pl7.app/vdj/isMainSequence"] === "true",
          );
      // If the selected columns cover the required chains allow numbering with in-house script
      return hasRequiredChains(cdr3Candidates);
    },
    { retentive: true },
  )

  .output("runChainLabels", (ctx) => {
    return ctx.outputs
      ?.resolve({ field: "chainLabels", assertFieldType: "Input", allowPermanentAbsence: true })
      ?.getDataAsJson();
  })

  .output("perChainStats", (ctx) => {
    const n = Number(
      ctx.outputs
        ?.resolve({ field: "nChains", assertFieldType: "Input", allowPermanentAbsence: true })
        ?.getDataAsJson(),
    );
    if (!n || !Number.isFinite(n)) return undefined;
    return Array.from({ length: n }, (_, i) => {
      const tsv = ctx.outputs?.resolve(`statsTsvContent_${i}`)?.getDataAsString();
      if (!tsv) return undefined;
      const lines = tsv.trim().split("\n");
      if (lines.length !== 2) return undefined;
      const headers = lines[0].split("\t");
      const values = lines[1].split("\t");
      const beforeIndex = headers.indexOf("nClonotypesBefore");
      const afterIndex = headers.indexOf("nClonotypesAfter");
      if (beforeIndex === -1 || afterIndex === -1) return undefined;
      // Written by every run: equal to nClonotypesAfter when no top-N cut applied.
      const retainedIndex = headers.indexOf("nClonotypesRetained");
      const retained = retainedIndex !== -1 ? parseInt(values[retainedIndex], 10) : NaN;
      return {
        nClonotypesBefore: parseInt(values[beforeIndex], 10),
        nClonotypesAfter: parseInt(values[afterIndex], 10),
        nClonotypesRetained: Number.isNaN(retained) ? undefined : retained,
      };
    });
  })

  .output("perChainNumberingStats", (ctx) => {
    const chainCount = Number(
      ctx.outputs
        ?.resolve({ field: "nChains", assertFieldType: "Input", allowPermanentAbsence: true })
        ?.getDataAsJson(),
    );
    if (!ctx.data.numberingScheme || !chainCount || !Number.isFinite(chainCount)) {
      return undefined;
    }
    return Array.from({ length: chainCount }, (_, chainIdx) => {
      if (isCdr3Numbering(ctx.outputs, chainIdx)) {
        return undefined;
      }
      const tsv = ctx.outputs
        ?.resolve({
          field: `numberingStatsContent_${chainIdx}`,
          assertFieldType: "Input",
          allowPermanentAbsence: true,
        })
        ?.getDataAsString();
      return parseNumberingStats(tsv);
    });
  })

  .output("perChainAnarciLog", (ctx) => {
    const chainCount = Number(
      ctx.outputs
        ?.resolve({ field: "nChains", assertFieldType: "Input", allowPermanentAbsence: true })
        ?.getDataAsJson(),
    );
    if (!chainCount || !Number.isFinite(chainCount)) {
      return undefined;
    }
    return Array.from({ length: chainCount }, (_, chainIdx) => {
      if (isCdr3Numbering(ctx.outputs, chainIdx)) {
        return undefined;
      }
      return ctx.outputs
        ?.resolve({
          field: `anarciLog_${chainIdx}`,
          assertFieldType: "Input",
          allowPermanentAbsence: true,
        })
        ?.getLogHandle();
    });
  })

  .output("perChainNumberingMethod", (ctx) => {
    if (!ctx.data.numberingScheme) return undefined;
    const n = Number(
      ctx.outputs
        ?.resolve({ field: "nChains", assertFieldType: "Input", allowPermanentAbsence: true })
        ?.getDataAsJson(),
    );
    if (!n || !Number.isFinite(n)) return undefined;
    return Array.from({ length: n }, (_, i) => {
      return ctx.outputs
        ?.resolve({
          field: `numberingMethod_${i}`,
          assertFieldType: "Input",
          allowPermanentAbsence: true,
        })
        ?.getDataAsJson();
    });
  })

  .output("isRunning", (ctx) => ctx.outputs?.getIsReadyOrError() === false)

  .title(() => "Redefine Clonotypes")

  .subtitle((ctx) => ctx.data.customBlockLabel || defaultSubtitle(ctx.data))

  .sections((_ctx) => [{ type: "link", href: "/", label: strings.titles.main }])

  .done();

export type BlockOutputs = InferOutputsType<typeof platforma>;

export { defaultSubtitle } from "./label";

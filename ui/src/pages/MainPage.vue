<script setup lang="ts">
import { defaultSubtitle } from "@platforma-open/milaboratories.redefine-clonotypes.model";
import type { DatasetSelection } from "@platforma-sdk/model";
import { createDatasetSelection, createPrimaryRef, plRefsEqual } from "@platforma-sdk/model";
import {
  PlAccordionSection,
  PlAlert,
  PlBlockPage,
  PlBtnGhost,
  PlDatasetSelector,
  PlDropdown,
  PlDropdownMulti,
  PlLogView,
  PlMaskIcon24,
  PlNumberField,
  PlSectionSeparator,
  PlSlideModal,
  PlTabs,
} from "@platforma-sdk/ui-vue";
import { computed, ref, watch, watchEffect } from "vue";
import { useApp } from "../app";

const app = useApp();
const anarciLogOpen = ref(false);

// Mirrors the model's run gate, so the reason shows on the field rather than only
// on Run.
const topClonotypesError = computed(() => {
  const n = app.model.data.topClonotypes;
  if (n === undefined) return undefined;
  if (!Number.isInteger(n)) return "Value must be a whole number";
  if (n < 2) return "Value must be 2 or more";
  return undefined;
});

// Block is valid when a run, at least one chain, and at least one definition column
// are selected, and every field-level value passes its own check
const isValid = computed(
  () =>
    app.model.data.inputRef !== undefined &&
    app.model.data.selectedChainRefs.length > 0 &&
    (app.model.data.clonotypeDefinition?.length ?? 0) > 0 &&
    topClonotypesError.value === undefined,
);

const numberingAvailable = computed(() => app.model.outputs.numberingAvailable === true);
const numberingDisabled = computed(
  () => app.model.data.selectedChainRefs.length === 0 || !numberingAvailable.value,
);

// Show chain selector only when the selected run has multiple chains (e.g., single-cell with IG + TCR)
const showChainSelector = computed(() => (app.model.outputs.chainOptions?.length ?? 0) > 1);

const numberingSchemeOptions = [
  { label: "IMGT", value: "imgt" },
  { label: "Kabat", value: "kabat" },
  { label: "Chothia", value: "chothia" },
];

// Reset numbering scheme when run is cleared or numbering becomes unavailable
watchEffect(() => {
  if (app.model.data.inputRef === undefined || app.model.outputs.numberingAvailable === false) {
    app.model.data.numberingScheme = undefined;
  }
});

// Stable fingerprint of chain options — reduces the option array to a primitive string
// so Vue's watch compares by value, not reference. This prevents false triggers from
// model re-evaluations that produce new array objects with identical contents.
// Built from the refs: runs with the same chains have the same labels.
const chainOptionsKey = computed(() => {
  const options = app.model.outputs.chainOptions;
  if (!options || options.length === 0) return "";
  return options.map((opt) => `${opt.value.blockId}/${opt.value.name}`).join("\0");
});

// Keep the selected chains that are still offered, or select all when none is (run switch,
// initial load). A subset offers only its own chain, so this also drops the other chains when
// a subset is picked, or when the subset moves to another chain.
watch(
  chainOptionsKey,
  () => {
    const options = app.model.outputs.chainOptions;
    if (!options || options.length === 0) return;
    const selected = app.model.data.selectedChainRefs;
    const kept = selected.filter((ref) => options.some((opt) => plRefsEqual(opt.value, ref, true)));
    if (kept.length === 0) {
      app.model.data.selectedChainRefs = options.map((opt) => opt.value);
    } else if (kept.length < selected.length) {
      app.model.data.selectedChainRefs = kept;
    }
  },
  { immediate: true },
);

// The selector picks a run, or a run plus a subset of one of its chains.
// Switching the run clears its dependent args; switching only the subset keeps them (the
// chain watch above drops chains the subset doesn't cover).
const inputSelection = computed<DatasetSelection | undefined>({
  get: () => {
    const { inputRef, filterRef } = app.model.data;
    if (inputRef === undefined) return undefined;
    return createDatasetSelection(createPrimaryRef(inputRef, filterRef));
  },
  set: (selection) => {
    const inputRef = selection?.primary.column;
    const prev = app.model.data.inputRef;
    const sameRun =
      inputRef !== undefined && prev !== undefined && plRefsEqual(inputRef, prev, true);
    app.model.data.inputRef = inputRef;
    app.model.data.filterRef = selection?.primary.filter;
    if (sameRun) return;
    app.model.data.selectedChainRefs = [];
    app.model.data.numberingScheme = undefined;
    app.model.data.clonotypeDefinition = [];
  },
});

// Chain labels from the workflow that produced the last results.
// These are always in sync with the stats indices regardless of current UI selection.
const chainLabels = computed(
  () => (app.model.outputs.runChainLabels as string[] | undefined) ?? [],
);

// Detect stale results: snapshot the dataset and subset when stats arrive, then compare against
// the current selection. Hides results when the user switches either before the new run completes.
const currentSelection = () =>
  JSON.stringify([app.model.data.inputRef, app.model.data.filterRef ?? null]);
const resultsRunRef = ref<unknown>(undefined);
watch(
  () => app.model.outputs.perChainStats,
  (stats) => {
    if (stats && stats.length > 0) {
      resultsRunRef.value = currentSelection();
    }
  },
  { immediate: true },
);
const resultsMatchCurrentArgs = computed(() => {
  if (!resultsRunRef.value) return false;
  return resultsRunRef.value === currentSelection();
});

// True if at least one non-empty chain produced an ANARCI log
const hasAnyAnarciLog = computed(
  () =>
    app.model.outputs.perChainAnarciLog?.some(
      (log, i) => log != null && (app.model.outputs.perChainStats?.[i]?.nClonotypesBefore ?? 0) > 0,
    ) ?? false,
);

// --- ANARCI log modal: one tab per chain that has a log ---

// Build tab options from chain labels, filtering to chains that have logs and non-empty input
const anarciLogTabOptions = computed(() =>
  chainLabels.value
    .map((label, i) => ({ label, value: String(i) }))
    .filter(
      (_, i) =>
        app.model.outputs.perChainAnarciLog?.[i] != null &&
        (app.model.outputs.perChainStats?.[i]?.nClonotypesBefore ?? 0) > 0,
    ),
);

// Track active tab; reset to first available if current tab disappears (e.g., chain deselected)
const activeAnarciTab = ref<string>("0");
watch(
  anarciLogTabOptions,
  (opts) => {
    if (opts.length > 0 && !opts.some((o) => o.value === activeAnarciTab.value)) {
      activeAnarciTab.value = opts[0].value;
    }
  },
  { immediate: true },
);

// Derive active chain's log and numbering stats from the selected tab index
const activeAnarciLogIdx = computed(() => Number(activeAnarciTab.value));
const activeAnarciLog = computed(
  () => app.model.outputs.perChainAnarciLog?.[activeAnarciLogIdx.value],
);
const activeAnarciNumberingStats = computed(
  () => app.model.outputs.perChainNumberingStats?.[activeAnarciLogIdx.value],
);

// True when the top-N cut actually removed clonotypes from this chain's output.
function wasCut(
  stats: { nClonotypesAfter: number; nClonotypesRetained?: number } | undefined,
): boolean {
  if (!stats || stats.nClonotypesRetained === undefined) return false;
  return stats.nClonotypesRetained < stats.nClonotypesAfter;
}

// Per-chain numbering warning message. Warns when ANARCI couldn't number many clonotypes.
function numberingWarningForChain(ns: { total: number; numbered: number } | undefined) {
  if (!ns) return undefined;
  if (ns.numbered === 0) {
    return `ANARCI could not number any of the ${ns.total.toLocaleString()} clonotypes. The framework regions may be too divergent from known germline sequences.`;
  }
  if (ns.numbered < ns.total * 0.5) {
    return `ANARCI could only number ${ns.numbered.toLocaleString()} of ${ns.total.toLocaleString()} clonotypes. The framework regions may be divergent from known germline sequences. Unnumbered clonotypes are excluded from the output.`;
  }
  return undefined;
}
</script>

<template>
  <PlBlockPage
    v-model:subtitle="app.model.data.customBlockLabel"
    :subtitle-placeholder="defaultSubtitle(app.model.data)"
    title="Redefine Clonotypes"
  >
    <!-- Input selection: VDJ dataset → chains → definition columns -->
    <PlDatasetSelector
      v-model="inputSelection"
      label="VDJ dataset"
      :options="app.model.outputs.inputOptions"
    >
      <template #tooltip>
        Pick a run, or a subset of one of its chains (bulk) or receptors (single-cell). With a
        subset, only that chain or receptor is redefined, and only the subset's clonotypes.
      </template>
    </PlDatasetSelector>

    <!-- Only shown when multiple chains available (single-cell with multiple receptor types) -->
    <PlDropdownMulti
      v-if="showChainSelector"
      v-model="app.model.data.selectedChainRefs"
      label="Select Chains"
      :options="app.model.outputs.chainOptions"
      :disabled="!app.model.data.inputRef"
    />

    <PlDropdownMulti
      v-model="app.model.data.clonotypeDefinition"
      label="New clonotype definition"
      :options="app.model.outputs.clonotypeDefinitionOptions"
      :disabled="app.model.data.selectedChainRefs.length === 0"
    >
      <template v-if="showChainSelector" #tooltip>
        In single-cell data, both chains (A and B) will be redefined using the same selected
        features.
      </template>
    </PlDropdownMulti>

    <PlNumberField
      v-model="app.model.data.topClonotypes"
      label="Keep top clonotypes"
      placeholder="All"
      :minValue="2"
      :step="1"
      :error-message="topClonotypesError"
    >
      <template #tooltip>
        Keep only this many redefined clonotypes, ranked by their total abundance summed across
        samples. Leave empty to keep all of them. <br />
        Abundance fractions are still reported relative to all input clonotypes of the sample (the
        picked subset, if any), not to the retained top clonotypes.
      </template>
    </PlNumberField>

    <PlAccordionSection label="Advanced Settings">
      <PlDropdown
        v-if="numberingAvailable"
        v-model="app.model.data.numberingScheme"
        label="Numbering schema"
        placeholder="None"
        :options="numberingSchemeOptions"
        :disabled="numberingDisabled"
        :clearable="true"
      >
        <template #tooltip>
          Apply IMGT, Kabat, or Chothia numbering. Requires datasets with VDJRegion or
          VDJRegionInFrame sequences or assembled on CDR3 (In this case, only the CDR3 region will
          be numbered). Transformed features are used for clonotype definition.
        </template>
      </PlDropdown>

      <PlSectionSeparator>Resource Allocation</PlSectionSeparator>
      <PlNumberField
        v-model="app.model.data.mem"
        label="Memory (GiB)"
        :minValue="1"
        :step="1"
        :maxValue="1012"
      >
        <template #tooltip> Sets the amount of memory to use for the computation. </template>
      </PlNumberField>

      <PlNumberField
        v-model="app.model.data.cpu"
        label="CPU (cores)"
        :minValue="1"
        :step="1"
        :maxValue="128"
      >
        <template #tooltip> Sets the number of CPU cores to use for the computation. </template>
      </PlNumberField>
    </PlAccordionSection>

    <!-- Validation message when inputs are incomplete -->
    <PlAlert v-if="!isValid" type="info">
      Please select a VDJ dataset, chains, and a new clonotype definition.
    </PlAlert>

    <!-- Results section: shown only when not running and results match the current selection -->
    <template v-else-if="!app.model.outputs.isRunning && resultsMatchCurrentArgs">
      <div style="display: flex; align-items: center; justify-content: space-between">
        <h3>Results</h3>
        <PlBtnGhost v-if="hasAnyAnarciLog" @click.stop="() => (anarciLogOpen = true)">
          ANARCI Log
          <template #append>
            <PlMaskIcon24 name="file-logs" />
          </template>
        </PlBtnGhost>
      </div>

      <!-- Per-chain stats: one block per chain from the last run -->
      <div
        v-for="(stats, chainIdx) in app.model.outputs.perChainStats"
        :key="chainIdx"
        class="results"
      >
        <!-- Chain label header only shown when multiple chains were processed -->
        <h4 v-if="chainLabels.length > 1" style="margin: 0 0 4px 0">{{ chainLabels[chainIdx] }}</h4>
        <PlAlert v-if="stats && stats.nClonotypesBefore === 0" type="warn">
          The input dataset or subset is empty. Please choose a different one.
        </PlAlert>
        <template v-else>
          <PlAlert
            v-if="numberingWarningForChain(app.model.outputs.perChainNumberingStats?.[chainIdx])"
            type="warn"
          >
            {{ numberingWarningForChain(app.model.outputs.perChainNumberingStats?.[chainIdx]) }}
          </PlAlert>
          <p>Input clonotypes: {{ stats?.nClonotypesBefore?.toLocaleString() ?? "N/A" }}</p>
          <!-- ANARCI numbering: show count of successfully numbered clonotypes -->
          <p
            v-if="
              app.model.data.numberingScheme !== undefined &&
              app.model.outputs.perChainNumberingMethod?.[chainIdx] === 'anarci'
            "
          >
            Successfully numbered with ANARCI:
            {{
              app.model.outputs.perChainNumberingStats?.[chainIdx]?.numbered?.toLocaleString() ??
              "N/A"
            }}
          </p>
          <!-- CDR3 numbering: all clonotypes are "numbered" (trimming only, no alignment) -->
          <p
            v-else-if="
              app.model.data.numberingScheme !== undefined &&
              app.model.outputs.perChainNumberingMethod?.[chainIdx] === 'cdr3'
            "
          >
            Successfully numbered based on CDR3
          </p>
          <!-- "Output" always labels the count actually exported, so it moves to
               the second line when a cut applied. Equal counts mean fewer
               clonotypes existed than the requested N, i.e. nothing was cut. -->
          <p>
            {{
              wasCut(stats)
                ? "Clonotypes after redefinition:"
                : "Output clonotypes after redefinition:"
            }}
            {{ stats?.nClonotypesAfter?.toLocaleString() ?? "N/A" }}
          </p>
          <p v-if="wasCut(stats)">
            Output clonotypes after top selection:
            {{ stats?.nClonotypesRetained?.toLocaleString() ?? "N/A" }}
          </p>
        </template>
      </div>
    </template>

    <!-- ANARCI log slide modal: tabbed per chain when multiple chains have logs -->
    <PlSlideModal v-model="anarciLogOpen" width="80%">
      <template #title>ANARCI Log</template>
      <!-- Tabs only shown when more than one chain has a log -->
      <PlTabs
        v-if="anarciLogTabOptions.length > 0"
        v-model="activeAnarciTab"
        :options="anarciLogTabOptions"
      />
      <!-- Unnumbered sequence samples for the active tab's chain -->
      <pre
        v-if="activeAnarciNumberingStats?.unnumberedSamples?.length"
        style="
          margin: 0;
          padding: 16px;
          font-size: 12px;
          white-space: pre-wrap;
          word-break: break-all;
          border-bottom: 1px solid var(--pl-color-border, #ddd);
        "
      >Sample of un-numbered sequences ({{ activeAnarciNumberingStats.unnumberedSamples.length }}):
      <template v-for="(sample, idx) in activeAnarciNumberingStats.unnumberedSamples" :key="idx">{{ sample }}
      </template></pre>
      <!-- Log stream for the active tab's chain -->
      <PlLogView v-if="activeAnarciLog" :log-handle="activeAnarciLog" />
    </PlSlideModal>
  </PlBlockPage>
</template>

import { useEffect, useState } from "react";

import { Button } from "../components/atoms/Button";
import { Input } from "../components/atoms/Input";
import { Select } from "../components/atoms/Select";
import { FormField } from "../components/molecules/FormField";
import { MillimetreInput } from "../components/molecules/MillimetreInput";
import { PageHeader } from "../components/molecules/PageHeader";
import { LabelPagePreview } from "../components/organisms/LabelPagePreview";
import { LabelQueueEditor } from "../components/organisms/LabelQueueEditor";
import { useArticlesQuery } from "../hooks/useArticles";
import { useCreateLabelTemplate, useLabelTemplatesQuery, useUpdateLabelTemplate } from "../hooks/useLabelTemplates";
import { buildLabelPages } from "../lib/labels/buildPages";
import type { LabelEntry, LabelGridConfig } from "../lib/labels/buildPages";
import { loadLabelDraft, saveLabelDraft } from "../lib/labels/labelDraft";
import { applyPrintPageStyle } from "../lib/printPage";
import { parseNumericInput } from "../lib/utils";
import { PAPER_ORIENTATION_LABELS, PAPER_ORIENTATIONS } from "../types/labelTemplate";
import type { PaperOrientation } from "../types/labelTemplate";
import { RECEIPT_PAPER_SIZES } from "../types/settings";
import type { ReceiptPaperSize } from "../types/settings";

function applyPrintStyle(paperSize: ReceiptPaperSize, orientation: PaperOrientation) {
  applyPrintPageStyle(`@page { size: ${paperSize} ${orientation}; margin: 0; }`);
}

export function LabelsPage() {
  const { data: articles, isLoading } = useArticlesQuery();
  const { data: templates } = useLabelTemplatesQuery();
  const createTemplate = useCreateLabelTemplate();
  const updateTemplate = useUpdateLabelTemplate();

  const [draft, setDraft] = useState(loadLabelDraft);
  const { config, startOffset, templateId: selectedTemplateId } = draft;
  useEffect(() => saveLabelDraft(draft), [draft]);

  const activeArticles = (articles ?? []).filter((a) => a.active);
  const articlesByCode = new Map(activeArticles.map((a) => [a.code, a]));
  const entries = draft.entries.flatMap((entry): LabelEntry[] => {
    const article = articlesByCode.get(entry.articleCode);
    return article ? [{ article, quantity: entry.quantity }] : [];
  });
  const activeTemplates = (templates ?? []).filter((t) => t.active);
  const selectedTemplate = activeTemplates.find((t) => String(t.id) === selectedTemplateId);
  const pages = buildLabelPages(entries, config.columns, config.rows, Math.max(0, startOffset - 1));
  const labelCount = entries.reduce((sum, entry) => sum + entry.quantity, 0);

  function setEntries(next: LabelEntry[]) {
    setDraft((prev) => ({
      ...prev,
      entries: [
        // Not shown at the moment, e.g. deactivated: kept until "Neue Etiketten".
        ...prev.entries.filter((entry) => !articlesByCode.has(entry.articleCode)),
        ...next.map((entry) => ({ articleCode: entry.article.code, quantity: entry.quantity })),
      ],
    }));
  }

  /** The next sheet is usually of the same kind: template and grid stay. */
  function startNewLabels() {
    setDraft((prev) => ({ ...prev, entries: [], startOffset: 1 }));
  }

  function updateConfig<K extends keyof LabelGridConfig>(key: K, value: LabelGridConfig[K]) {
    setDraft((prev) => ({ ...prev, config: { ...prev.config, [key]: value } }));
  }

  function applyTemplate(templateId: string) {
    const template = activeTemplates.find((t) => String(t.id) === templateId);
    setDraft((prev) => ({
      ...prev,
      templateId,
      config: template
        ? {
            paperSize: template.paperSize,
            orientation: template.orientation,
            columns: template.columns,
            rows: template.rows,
            labelWidthMm: template.labelWidthMm,
            labelHeightMm: template.labelHeightMm,
            gapXMm: template.gapXMm,
            gapYMm: template.gapYMm,
            marginXMm: template.marginXMm,
            marginYMm: template.marginYMm,
          }
        : prev.config,
    }));
  }

  function saveAsTemplate() {
    const name = window.prompt("Name der Vorlage:");
    if (!name || !name.trim()) return;
    createTemplate.mutate({
      name: name.trim(),
      paperSize: config.paperSize,
      orientation: config.orientation,
      columns: config.columns,
      rows: config.rows,
      labelWidthMm: config.labelWidthMm,
      labelHeightMm: config.labelHeightMm,
      gapXMm: config.gapXMm,
      gapYMm: config.gapYMm,
      marginXMm: config.marginXMm,
      marginYMm: config.marginYMm,
    });
  }

  function updateSelectedTemplate() {
    if (!selectedTemplate) return;
    updateTemplate.mutate({
      id: selectedTemplate.id,
      name: selectedTemplate.name,
      active: selectedTemplate.active,
      paperSize: config.paperSize,
      orientation: config.orientation,
      columns: config.columns,
      rows: config.rows,
      labelWidthMm: config.labelWidthMm,
      labelHeightMm: config.labelHeightMm,
      gapXMm: config.gapXMm,
      gapYMm: config.gapYMm,
      marginXMm: config.marginXMm,
      marginYMm: config.marginYMm,
    });
  }

  function handlePrint() {
    applyPrintStyle(config.paperSize, config.orientation);
    window.print();
  }

  return (
    <section>
      <PageHeader
        title="Etiketten"
        action={
          <Button
            type="button"
            variant="secondary"
            onClick={startNewLabels}
            disabled={draft.entries.length === 0 && startOffset === 1}
          >
            Neue Etiketten
          </Button>
        }
      />

      {isLoading && <p>Wird geladen...</p>}

      {articles && (
        <>
          <div className="labels-layout no-print">
            <div className="labels-layout-column">
              <LabelQueueEditor articles={activeArticles} entries={entries} onChange={setEntries} />

              <div className="settings-section">
                <h2>Vorlage</h2>
                <div className="label-config-grid">
                  <FormField label="Gespeicherte Vorlage" htmlFor="label-template">
                    <Select
                      id="label-template"
                      value={selectedTemplateId}
                      onValueChange={applyTemplate}
                      placeholder="Keine Vorlage"
                      options={activeTemplates.map((t) => ({ value: String(t.id), label: t.name }))}
                    />
                  </FormField>
                  <FormField label="Papierformat" htmlFor="label-paper-size">
                    <Select
                      id="label-paper-size"
                      value={config.paperSize}
                      onValueChange={(value) => updateConfig("paperSize", value as ReceiptPaperSize)}
                      options={RECEIPT_PAPER_SIZES.map((size) => ({ value: size, label: size }))}
                    />
                  </FormField>
                  <FormField label="Ausrichtung" htmlFor="label-orientation">
                    <Select
                      id="label-orientation"
                      value={config.orientation}
                      onValueChange={(value) => updateConfig("orientation", value as PaperOrientation)}
                      options={PAPER_ORIENTATIONS.map((o) => ({ value: o, label: PAPER_ORIENTATION_LABELS[o] }))}
                    />
                  </FormField>
                </div>
                <div className="form-actions">
                  {selectedTemplate && (
                    <Button type="button" onClick={updateSelectedTemplate} disabled={updateTemplate.isPending}>
                      Vorlage "{selectedTemplate.name}" aktualisieren
                    </Button>
                  )}
                  <Button type="button" variant="secondary" onClick={saveAsTemplate} disabled={createTemplate.isPending}>
                    Als neue Vorlage speichern
                  </Button>
                </div>
                {createTemplate.error && <p className="field-error">{createTemplate.error.message}</p>}
                {updateTemplate.error && <p className="field-error">{updateTemplate.error.message}</p>}
                {updateTemplate.isSuccess && <p className="muted">Vorlage aktualisiert.</p>}
              </div>
            </div>

            <div className="labels-layout-column">
              <div className="settings-section">
                <h2>Rasterangabe</h2>
                <div className="label-config-grid">
                  <FormField label="Spalten" htmlFor="label-columns">
                    <Input
                      id="label-columns"
                      type="text"
                      inputMode="numeric"
                      value={config.columns}
                      onChange={(e) => updateConfig("columns", parseNumericInput(e.target.value, config.columns))}
                    />
                  </FormField>
                  <FormField label="Zeilen" htmlFor="label-rows">
                    <Input
                      id="label-rows"
                      type="text"
                      inputMode="numeric"
                      value={config.rows}
                      onChange={(e) => updateConfig("rows", parseNumericInput(e.target.value, config.rows))}
                    />
                  </FormField>
                  <FormField label="Etikettenbreite (mm)" htmlFor="label-width">
                    <MillimetreInput
                      id="label-width"
                      value={config.labelWidthMm}
                      onChange={(value) => updateConfig("labelWidthMm", value)}
                    />
                  </FormField>
                  <FormField label="Etikettenhöhe (mm)" htmlFor="label-height">
                    <MillimetreInput
                      id="label-height"
                      value={config.labelHeightMm}
                      onChange={(value) => updateConfig("labelHeightMm", value)}
                    />
                  </FormField>
                  <FormField label="Abstand horizontal (mm)" htmlFor="label-gap-x">
                    <MillimetreInput
                      id="label-gap-x"
                      value={config.gapXMm}
                      onChange={(value) => updateConfig("gapXMm", value)}
                    />
                  </FormField>
                  <FormField label="Abstand vertikal (mm)" htmlFor="label-gap-y">
                    <MillimetreInput
                      id="label-gap-y"
                      value={config.gapYMm}
                      onChange={(value) => updateConfig("gapYMm", value)}
                    />
                  </FormField>
                  <FormField label="Seitenrand links/rechts (mm)" htmlFor="label-margin-x">
                    <MillimetreInput
                      id="label-margin-x"
                      value={config.marginXMm}
                      onChange={(value) => updateConfig("marginXMm", value)}
                    />
                  </FormField>
                  <FormField label="Seitenrand oben/unten (mm)" htmlFor="label-margin-y">
                    <MillimetreInput
                      id="label-margin-y"
                      value={config.marginYMm}
                      onChange={(value) => updateConfig("marginYMm", value)}
                    />
                  </FormField>
                  <FormField label="Start bei Etikette Nr." htmlFor="label-offset">
                    <Input
                      id="label-offset"
                      type="text"
                      inputMode="numeric"
                      value={startOffset}
                      onChange={(e) => {
                        const next = parseNumericInput(e.target.value, startOffset);
                        setDraft((prev) => ({ ...prev, startOffset: next }));
                      }}
                    />
                  </FormField>
                </div>
                <p className="muted">
                  {config.columns * config.rows} Etiketten pro Bogen. Bereits benutzte Etiketten eines
                  teilweise bedruckten Bogens lassen sich über die Start-Position überspringen.
                </p>
              </div>
            </div>
          </div>

          <div className="label-page-preview-section">
            <div className="label-page-preview-header no-print">
              <h2>Seitenansicht</h2>
              <Button type="button" onClick={handlePrint} disabled={labelCount === 0}>
                Etiketten drucken
              </Button>
            </div>
            {labelCount === 0 && (
              <p className="muted no-print">Artikel auswählen, um sie auf dem Bogen zu sehen.</p>
            )}
            <LabelPagePreview config={config} pages={pages} />
          </div>
        </>
      )}
    </section>
  );
}

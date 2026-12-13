export interface DocumentMetaProps {
  /** Up to two label/value pairs per line, e.g. [["Rechnungs-Nr.", "00012"], ["Datum", "07.12.2026"]]. */
  lines: [label: string, value: string][][];
}

/**
 * The numbers and dates under the title of a document, two to a line, so the
 * first page keeps room for its items and the payment part.
 */
export function DocumentMeta({ lines }: DocumentMetaProps) {
  return (
    <dl className="document-meta">
      {lines.flatMap((pairs, lineIndex) =>
        [0, 1].map((column) => {
          const pair = pairs[column];
          return pair ? (
            <div key={`${lineIndex}-${column}`} className="document-meta-pair">
              <dt>{pair[0]}</dt>
              <dd>{pair[1]}</dd>
            </div>
          ) : (
            <div key={`${lineIndex}-${column}`} />
          );
        }),
      )}
    </dl>
  );
}

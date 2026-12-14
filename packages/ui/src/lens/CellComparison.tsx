import { useMemo } from "react";
import { compareSelections } from "./compareRanges";

export function Compare({ a, b, pt }: { a: string; b: string; pt: boolean }) {
  const result = useMemo(() => compareSelections(a, b), [a, b]);
  if (!result) return null;
  if (result.mismatch)
    return (
      <p role="status">
        {pt
          ? "Selecione intervalos A e B com a mesma quantidade de linhas e colunas."
          : "Choose ranges A and B with matching row and column counts."}
      </p>
    );
  return (
    <section className="ol-diff">
      <strong>{pt ? "Comparação local de A e B" : "Local comparison of A and B"}</strong>
      <p role="status">
        {result.count}{" "}
        {result.count === 1
          ? pt
            ? "célula comparada"
            : "cell compared"
          : pt
            ? "células comparadas"
            : "cells compared"}{" "}
        · {result.differences.length}{" "}
        {result.differences.length === 1 ? (pt ? "diferença" : "difference") : pt ? "diferenças" : "differences"}
      </p>
      <small>
        {pt
          ? "Valores exatos, alinhados por posição. Confira o período e a unidade."
          : "Exact values by position. Check the period and units."}
      </small>
      {result.differences.length > 0 && (
        <div>
          <table>
            <thead>
              <tr>
                <th>A</th>
                <th>B</th>
              </tr>
            </thead>
            <tbody>
              {result.differences.map((x) => (
                <tr key={x.a}>
                  <td>
                    <b>{x.a}</b> {JSON.stringify(x.left)}
                  </td>
                  <td>
                    <b>{x.b}</b> {JSON.stringify(x.right)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

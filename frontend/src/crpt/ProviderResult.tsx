import { Alert, Button } from '@mui/material';
import { saveProviderFile, type ProviderRow } from './trueApi';

export function ProviderResult({ data }: { data: ProviderRow }) {
  const rows = Array.isArray(data.items) ? (data.items as ProviderRow[]) : null;
  const text = JSON.stringify(data, null, 2);
  return (
    <div className="space-y-3">
      {rows &&
        (rows.length === 0 ? (
          <Alert severity="info">По выбранным условиям коды не найдены.</Alert>
        ) : (
          <div className="overflow-auto max-h-96">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th>Код идентификации</th>
                  <th>GTIN</th>
                  <th>Статус</th>
                  <th>Дата эмиссии</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={index}>
                    {[row.cis ?? row.sgtin, row.gtin, row.status, row.emissionDate].map(
                      (cell, i) => (
                        <td key={i} className="py-2 pr-4">
                          {String(cell ?? '—')}
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      <details open={!rows}>
        <summary>Ответ ГИС МТ</summary>
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all p-3 text-xs">
          {text}
        </pre>
      </details>
      <Button
        variant="outlined"
        onClick={() =>
          saveProviderFile(new Blob([text], { type: 'application/json' }), 'gis-mt.json')
        }
      >
        Скачать JSON
      </Button>
      {typeof data.content === 'string' && (
        <Button onClick={() => saveProviderFile(new Blob([String(data.content)]), 'document.txt')}>
          Скачать исходный документ
        </Button>
      )}
    </div>
  );
}

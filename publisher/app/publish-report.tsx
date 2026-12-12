'use client';

import { useEffect, useState } from 'react';
import type { LocalDraft } from '@/lib/draft-recovery';
import { inspectDraft, type PublishCheck } from '@/lib/publish-check';

export function PublishReport({ report }: { report: PublishCheck }) {
  const { errors, warnings, new_images, new_bytes } = report;
  return (
    <div className="publish-report">
      {errors.length > 0 && (
        <section className="publish-errors">
          <strong>需要修正</strong>
          <ul>
            {errors.map((error, i) => (
              <li key={i}>{error}</li>
            ))}
          </ul>
        </section>
      )}
      {warnings.length > 0 && (
        <section>
          <strong>建议核对，不影响提交</strong>
          <ul>
            {warnings.map((warning, i) => (
              <li key={i}>{warning}</li>
            ))}
          </ul>
        </section>
      )}
      {report.topics.length > 0 && <p>有效主题 · {report.topics.join('、')}</p>}
      {report.series && (
        <p>
          系列 · {report.series}
          {report.order ? ` / 第 ${report.order} 篇` : ''}
          {report.series_checked && !errors.length ? ' · 已核对序号' : ''}
        </p>
      )}
      {report.private_images > 0 && (
        <p>
          私有图片 {report.private_images} 张
          {new_images !== null && ` · 新增 ${new_images} / 12 张`}
          {new_bytes !== null &&
            ` · ${(new_bytes / 1024 / 1024).toFixed(2)} / 20 MB`}
        </p>
      )}
      {report.remote_checked && !errors.length && (
        <p>仓库版本一致。站内引用已按仓库目录检查，外链未访问。</p>
      )}
    </div>
  );
}

// Local checks never read GitHub, upload the text or interrupt typing.
export function DraftHints({ draft }: { draft: LocalDraft }) {
  const [report, setReport] = useState<PublishCheck | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setReport(inspectDraft(draft).report), 550);
    return () => clearTimeout(timer);
  }, [draft]);
  if (!report || (!draft.title && !draft.body.replace(/^#\s*/, '')))
    return null;
  return (
    <details className="draft-hints">
      <summary>
        写作检查 ·{' '}
        {report.errors.length > 0
          ? `${report.errors.length} 项需要修正`
          : '未发现格式错误'}
        {report.warnings.length > 0 && ` · ${report.warnings.length} 条建议`}
      </summary>
      <PublishReport report={report} />
      <small>发布前会再核对仓库版本、站内引用、图片和系列序号。</small>
    </details>
  );
}

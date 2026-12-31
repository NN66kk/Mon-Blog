import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import { MarkdownCodeBlock } from '@/components/markdown-code-block';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { previewImageUrl } from '@/lib/editor-content';
import { PreviewImage } from './studio-elements';
import 'katex/dist/katex.min.css';

export default memo(function MarkdownPreview({
  body,
  path,
}: {
  body: string;
  path: string;
}) {
  return (
    <article className="prose">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          pre: MarkdownCodeBlock,
          img: ({ src, alt }) => {
            const source = typeof src === 'string' ? src : '';
            const resolved = previewImageUrl(source, path);
            if (!resolved)
              return (
                <span role="note">图片地址无效{alt ? `：${alt}` : ''}</span>
              );
            return (
              <PreviewImage src={resolved} alt={alt || ''} loading="lazy" />
            );
          },
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {body || '写下正文后，预览会出现在这里。'}
      </ReactMarkdown>
    </article>
  );
});

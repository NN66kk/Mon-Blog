import type { ComponentProps } from 'react';

// Opening a draft starts a new editor session. A document navigation lets the
// browser run the dirty-draft beforeunload guard and follow auth redirects.
export function DocumentLink({
  href,
  children,
  ...props
}: ComponentProps<'a'> & { href: string }) {
  return (
    <a href={href} {...props}>
      {children}
    </a>
  );
}

// Private R2 images require this browser's session. Do not send those URLs
// through a persistent image optimization cache.
export function PreviewImage({
  src,
  alt,
  loading = 'lazy',
}: {
  src: string;
  alt: string;
  loading?: 'eager' | 'lazy';
}) {
  return (
    // oxlint-disable-next-line nextjs/no-img-element
    <img
      src={src}
      alt={alt}
      loading={loading}
      decoding="async"
      referrerPolicy="no-referrer"
    />
  );
}

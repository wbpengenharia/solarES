import { useEffect, useState, type ComponentPropsWithoutRef } from 'react';
import { releaseContentUrl, resolveContentUrl } from '@/lib/contentAccess';

export default function ContentImage({ src, alt, ...props }: ComponentPropsWithoutRef<'img'>) {
  const [resolved, setResolved] = useState<{ original: string; url: string } | null>(null);
  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    setResolved(null);
    if (src) resolveContentUrl(src).then(url => {
      objectUrl = url !== src ? url : undefined;
      if (active) setResolved({ original: src, url });
      else if (objectUrl) releaseContentUrl(objectUrl);
    }).catch(() => { /* RLS denies quarantined or inaccessible files. */ });
    return () => { active = false; if (objectUrl) releaseContentUrl(objectUrl); };
  }, [src]);
  return <img {...props} alt={alt} src={resolved?.original === src ? resolved.url : undefined} />;
}

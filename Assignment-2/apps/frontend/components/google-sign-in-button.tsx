'use client';

import { useEffect, useRef, useState } from 'react';

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize(options: { client_id: string; callback: (response: { credential?: string }) => void }): void;
          renderButton(element: HTMLElement, options: { theme: 'outline'; size: 'large'; width: number; text: 'signin_with' }): void;
        };
      };
    };
  }
}

export function GoogleSignInButton({ onCredential, onError }: {
  onCredential: (idToken: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  const buttonRef = useRef<HTMLDivElement>(null);
  const credentialHandler = useRef(onCredential);
  const errorHandler = useRef(onError);
  const [available, setAvailable] = useState(false);
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;

  useEffect(() => { credentialHandler.current = onCredential; errorHandler.current = onError; }, [onCredential, onError]);

  useEffect(() => {
    if (!clientId || !buttonRef.current) return;
    let mounted = true;
    let initialized = false;
    const initialize = () => {
      const element = buttonRef.current;
      if (!mounted || initialized || !window.google || !element) return;
      initialized = true;
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: (response) => {
          if (!response.credential) {
            errorHandler.current('Google did not return an identity token.');
            return;
          }
          void credentialHandler.current(response.credential).catch((error: unknown) => errorHandler.current(error instanceof Error ? error.message : 'Google sign-in failed.'));
        },
      });
      window.google.accounts.id.renderButton(element, { theme: 'outline', size: 'large', width: 360, text: 'signin_with' });
      setAvailable(true);
    };
    const existing = document.getElementById('google-identity-services');
    if (existing) {
      if (window.google) initialize();
      else existing.addEventListener('load', initialize, { once: true });
    } else {
      const script = document.createElement('script');
      script.id = 'google-identity-services';
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.addEventListener('load', initialize, { once: true });
      script.addEventListener('error', () => errorHandler.current('Google sign-in could not be loaded.'), { once: true });
      document.head.appendChild(script);
    }
    return () => { mounted = false; };
  }, [clientId]);

  if (!clientId) return (
    <div className="mt-4 text-center" aria-label="Google sign in unavailable">
      <div className="flex h-10 items-center justify-center gap-2 rounded-lg border border-[#E1EAF3] bg-white text-sm font-semibold text-[#64748B]">
        <span aria-hidden="true" className="text-base font-bold">G</span> Continue with Google
      </div>
      <p className="mt-1 text-[11px] text-[#64748B]">Google sign-in is not configured.</p>
    </div>
  );
  return <div className="mt-4 flex min-h-10 justify-center" aria-label="Google sign in"><div ref={buttonRef} />{!available && <span className="sr-only">Loading Google sign-in</span>}</div>;
}

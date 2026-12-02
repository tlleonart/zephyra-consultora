import Script from 'next/script';

/**
 * Etiqueta de Google Ads (gtag.js).
 *
 * CERRADA POR DEFECTO, igual que la indexación (src/app/robots.ts): sólo se
 * emite si el entorno define NEXT_PUBLIC_GOOGLE_ADS_ID. La variable existe
 * únicamente en el proyecto de Vercel de PRODUCCIÓN de www; staging se compila
 * desde el mismo `main` y, sin la variable, no carga la etiqueta ni ensucia
 * las conversiones con tráfico de pruebas.
 *
 * NEXT_PUBLIC_* se hornea al compilar: cambiar el valor pide un redeploy.
 * El valor se valida contra el formato AW-<dígitos> porque termina dentro de
 * un <script> en línea; cualquier otra cosa no emite nada.
 */
const ADS_ID_PATTERN = /^AW-\d+$/;

export function GoogleAdsTag() {
  const id = process.env.NEXT_PUBLIC_GOOGLE_ADS_ID;
  if (!id || !ADS_ID_PATTERN.test(id)) return null;

  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${id}`}
        strategy="afterInteractive"
      />
      <Script id="google-ads-gtag" strategy="afterInteractive">
        {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', '${id}');`}
      </Script>
    </>
  );
}

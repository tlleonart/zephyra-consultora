import { ServicesSectionNuevo } from "./ServicesSectionNuevo";
import { ServicesSectionPrevio } from "./ServicesSectionPrevio";

/**
 * Elige el diseño de la sección Servicios.
 *
 * CERRADO POR DEFECTO, igual que la etiqueta de Ads (GoogleAdsTag): el diseño
 * nuevo sólo se muestra si el entorno define NEXT_PUBLIC_SERVICES_REDESIGN=1.
 * La variable existe únicamente en el proyecto de Vercel de STAGING, para que
 * la clienta lo revise allí; producción, compilada desde el mismo `main`, sigue
 * con el diseño anterior hasta que se apruebe.
 *
 * NEXT_PUBLIC_* se hornea al compilar: cambiar el valor pide un redeploy.
 */
export const ServicesSection = () =>
  process.env.NEXT_PUBLIC_SERVICES_REDESIGN === "1" ? (
    <ServicesSectionNuevo />
  ) : (
    <ServicesSectionPrevio />
  );

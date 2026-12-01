/* AeroLogger icons come from Phosphor (https://phosphoricons.com), the same set as the live site. */
import { AirplaneTilt, GlobeHemisphereWest, Image, MapPin, Notebook, User } from '@phosphor-icons/react';

const wrap = (Ph, weight = 'regular') =>
  function Icon({ className = 'h-6 w-6' }) {
    return <Ph className={className} weight={weight} aria-hidden="true" />;
  };
export const LogIcon = wrap(Notebook);
export const GalleryIcon = wrap(Image);
export const PublicIcon = wrap(GlobeHemisphereWest);
export const MapIcon = wrap(MapPin);
export const AccountIcon = wrap(User);
export const Logo = ({ className = 'h-4 w-4' }) => <AirplaneTilt className={className} weight="fill" aria-hidden="true" />;

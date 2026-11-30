/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** URL dasar aplikasi WMS, mis. https://wms.example.com — dipakai untuk tautan "Buka SO di WMS". */
  readonly VITE_WMS_URL?: string;
}

import type { GarageApi } from '../../shared/api'

declare global {
  interface Window {
    garage: GarageApi
  }
}

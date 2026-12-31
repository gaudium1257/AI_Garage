/** 화면이 본체에 보낼 수 있는 요청 전부. 여기에 없는 것은 화면에서 할 수 없다. */
export interface GarageApi {
  appVersion(): Promise<string>
}

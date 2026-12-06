import { requireOptionalNativeModule, type NativeModule } from 'expo';

declare class BoardPilotStudioModule extends NativeModule {
  importArchive(): Promise<string | null>;
  exportArchive(name: string, json: string): Promise<boolean>;
}

export default requireOptionalNativeModule<BoardPilotStudioModule>('BoardPilotStudio');

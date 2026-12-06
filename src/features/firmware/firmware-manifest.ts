import type { BoardProfileId } from '../boards/board-profiles';

export interface FirmwareManifest {
  readonly boardId: BoardProfileId;
  readonly version: string;
  readonly byteLength: number;
  readonly sha256: string;
  readonly uf2FamilyId: number;
  readonly minAddress: number;
  readonly maxAddressExclusive: number;
  readonly rp2350E10Workaround?: {
    readonly targetAddress: number;
    readonly blockSha256: string;
  };
}

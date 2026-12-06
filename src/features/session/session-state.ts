import type { UsbConnectionInfo } from '../../../modules/boardpilot-usb';
import type { BoardProfileId } from '../boards/board-profiles';
import { parseIdentity, type BoardIdentity } from '../protocol/frames';
import type { MicroPythonInfo } from './micropython-info';

export type { BoardIdentity } from '../protocol/frames';

type Context = {
  attempt: number;
  expectedProfile?: BoardProfileId;
  verifyingUpdate: boolean;
  copyOutcome?: 'confirmed' | 'indeterminate';
};

type Device = { deviceId: number };
type Port = Device & { connection: UsbConnectionInfo };
type ScriptStatus = { file: string; phase: 'sending' | 'running' | 'finished' | 'failed'; message?: string };

export type BoardSessionState = Context & (
  | { status: 'disconnected' | 'discovering' }
  | ({ status: 'permission' | 'connecting' } & Device)
  | ({ status: 'identifying' } & Port)
  | ({ status: 'monitoring'; verificationFailure?: string; microPython?: MicroPythonInfo; microPythonUsb?: boolean; replReady?: boolean; script?: ScriptStatus } & Port)
  | ({ status: 'ready'; identity: BoardIdentity; verifiedInstall: boolean } & Port)
  | { status: 'updating'; expectedProfile: BoardProfileId }
  | { status: 'recovery' | 'error'; reason: string }
);

export type SessionAction = { attempt: number } & (
  | { type: 'DISCOVER'; expectedProfile?: BoardProfileId }
  | ({ type: 'REQUEST_PERMISSION'; expectedProfile?: BoardProfileId } & Device)
  | ({ type: 'PERMISSION_GRANTED' } & Device)
  | ({ type: 'PORT_OPEN'; monitor?: boolean; microPythonUsb?: boolean } & Port)
  | { type: 'VERIFICATION_FAILED'; reason: string }
  | { type: 'MICROPYTHON_REPORTED'; sessionId: string; info: MicroPythonInfo }
  | { type: 'REPL_PROMPT'; ready: boolean }
  | { type: 'SCRIPT_STATUS'; sessionId: string; script: ScriptStatus }
  | ({ type: 'IDENTIFIED'; sessionId: string; identity: BoardIdentity } & Device)
  | { type: 'UPDATE_STARTED'; expectedProfile: BoardProfileId }
  | { type: 'WRITE_ENDED'; indeterminate: boolean }
  | { type: 'FAILED'; reason: string }
  | { type: 'DETACHED' | 'DISCONNECT' }
);

export const initialSession: BoardSessionState = {
  status: 'disconnected', attempt: 0, verifyingUpdate: false,
};

export function reduceSession(state: BoardSessionState, action: SessionAction): BoardSessionState {
  const { attempt } = action;
  const { expectedProfile, verifyingUpdate, copyOutcome } = state;
  const context = { attempt, expectedProfile, verifyingUpdate, copyOutcome };
  switch (action.type) {
    case 'DISCOVER':
      if (attempt <= state.attempt || state.status === 'updating' || state.status === 'ready') return state;
      return { ...context, status: 'discovering', expectedProfile: action.expectedProfile ?? expectedProfile };
    case 'REQUEST_PERMISSION': {
      const fromDiscovery = state.status === 'discovering' && attempt >= state.attempt;
      const fresh = attempt > state.attempt && ['disconnected', 'error', 'recovery'].includes(state.status);
      if (!fromDiscovery && !fresh) return state;
      return {
        ...context,
        status: 'permission',
        deviceId: action.deviceId,
        expectedProfile: verifyingUpdate ? expectedProfile : action.expectedProfile ?? expectedProfile,
      };
    }
    case 'UPDATE_STARTED':
      if (attempt <= state.attempt || !['disconnected', 'ready', 'monitoring', 'error', 'recovery'].includes(state.status)) return state;
      return { attempt, status: 'updating', expectedProfile: action.expectedProfile, verifyingUpdate: true };
    default:
      if (attempt !== state.attempt) return state;
  }

  switch (action.type) {
    case 'PERMISSION_GRANTED':
      return state.status === 'permission' && state.deviceId === action.deviceId
        ? { ...context, status: 'connecting', deviceId: action.deviceId } : state;
    case 'PORT_OPEN':
      return state.status === 'connecting' && state.deviceId === action.deviceId && action.connection.deviceId === action.deviceId
        ? {
          ...context, status: action.monitor ? 'monitoring' : 'identifying',
          deviceId: action.deviceId, connection: action.connection, microPythonUsb: action.microPythonUsb,
        } : state;
    case 'VERIFICATION_FAILED':
      return state.status === 'identifying'
        ? { ...state, status: 'monitoring', verificationFailure: action.reason }
        : state;
    case 'MICROPYTHON_REPORTED':
      return state.status === 'monitoring' && action.sessionId === state.connection.sessionId
        ? { ...state, microPython: action.info } : state;
    case 'REPL_PROMPT':
      return state.status === 'monitoring' && !!state.replReady !== action.ready
        ? { ...state, replReady: action.ready } : state;
    case 'SCRIPT_STATUS':
      return state.status === 'monitoring' && state.connection.sessionId === action.sessionId
        ? { ...state, script: action.script } : state;
    case 'IDENTIFIED': {
      if (state.status !== 'identifying' || state.deviceId !== action.deviceId ||
          state.connection.sessionId !== action.sessionId) return state;
      const identity = parseIdentity(action.identity, expectedProfile);
      if (!identity) return { ...context, status: verifyingUpdate ? 'recovery' : 'error', reason: 'identity' };
      return {
        ...state, status: 'ready', identity, expectedProfile: identity.boardId,
        verifiedInstall: copyOutcome !== undefined, verifyingUpdate: false, copyOutcome: undefined,
      };
    }
    case 'WRITE_ENDED':
      return state.status === 'updating'
        ? { ...context, status: 'discovering', copyOutcome: action.indeterminate ? 'indeterminate' : 'confirmed' } : state;
    case 'FAILED':
      if (state.status === 'disconnected' || state.status === 'error' || state.status === 'recovery') return state;
      return { ...context, status: verifyingUpdate ? 'recovery' : 'error', reason: action.reason };
    case 'DETACHED':
      if (state.status === 'updating' || state.status === 'discovering' || state.status === 'recovery') return state;
      if (state.status === 'monitoring' && verifyingUpdate) {
        return { ...context, status: 'recovery', reason: 'device-unavailable' };
      }
      return verifyingUpdate
        ? { ...context, status: 'discovering' }
        : { ...context, status: 'disconnected' };
    case 'DISCONNECT':
      if (state.status === 'monitoring' && verifyingUpdate && state.verificationFailure) {
        return { ...context, status: 'recovery', reason: state.verificationFailure };
      }
      return { attempt, status: 'disconnected', verifyingUpdate: false };
  }
}

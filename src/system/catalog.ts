import type { OpId } from '../../shared/contract.ts'
import type { Operation } from './operation.ts'
import { agentConnect } from './ops/agent-connect.ts'
import { agentDisconnect } from './ops/agent-disconnect.ts'
import { alwaysFix, unitAlways } from './ops/always.ts'
import { desktopInstall, desktopRemove } from './ops/desktop.ts'
import { devSite } from './ops/dev.ts'
import { firewallDisable } from './ops/firewall-disable.ts'
import { firewallEnable } from './ops/firewall-enable.ts'
import { machineReboot } from './ops/machine-reboot.ts'
import { machineUser } from './ops/machine-user.ts'
import { driveOffload, driveRecall } from '../drive/move.ts'
import { otgUpdate } from './ops/otg-update.ts'
import { packageInstall } from './ops/package-install.ts'
import { remoteInstall } from './ops/remote.ts'
import { spaceFree } from './ops/space-free.ts'
import { sshHarden } from './ops/ssh-harden.ts'
import { swapCreate } from './ops/swap-create.ts'
import { swapRemove } from './ops/swap-remove.ts'
import { toolDefault } from './ops/tool-default.ts'
import { toolInstall } from './ops/tool-install.ts'
import { toolRemove } from './ops/tool-remove.ts'
import { toolUpdate } from './ops/tool-update.ts'
import { unitRestart } from './ops/unit-restart.ts'
import { unitStart } from './ops/unit-start.ts'
import { unitStop } from './ops/unit-stop.ts'
import { updatesAuto } from './ops/updates-auto.ts'
import { updatesInstall } from './ops/updates-install.ts'

/** Everything that can be asked. What is not here is asked to an AI, in a conversation. */
export const catalog: { [Id in OpId]: Operation<Id> } = {
  'unit.start': unitStart, 'unit.stop': unitStop, 'unit.restart': unitRestart,
  'updates.install': updatesInstall, 'updates.auto': updatesAuto, 'package.install': packageInstall,
  'tool.install': toolInstall, 'tool.update': toolUpdate, 'tool.remove': toolRemove, 'tool.default': toolDefault,
  'agent.connect': agentConnect, 'agent.disconnect': agentDisconnect,
  'swap.create': swapCreate, 'swap.remove': swapRemove, 'space.free': spaceFree,
  'firewall.enable': firewallEnable, 'firewall.disable': firewallDisable, 'ssh.harden': sshHarden,
  'machine.reboot': machineReboot, 'machine.user': machineUser,
  'desktop.install': desktopInstall, 'desktop.remove': desktopRemove,
  'otg.update': otgUpdate, 'remote.install': remoteInstall,
  'always.fix': alwaysFix, 'unit.always': unitAlways, 'dev.site': devSite,
  'drive.offload': driveOffload, 'drive.recall': driveRecall,
}

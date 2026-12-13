import React from "react";
import { LiveAssemblyRoom } from "../components/assembly/LiveAssemblyRoom";
import type { LiveAssemblyRoomProps } from "../types/atharStudio";

interface AssemblyRoomPageProps extends LiveAssemblyRoomProps {
  /**
   * Package 4B drop-in mount slot for `LiveAssemblyRoom`.
   * Defaults to rendering `<LiveAssemblyRoom />` with synchronized timeline, asset guard bin, and critic inspector.
   */
  renderRoom?: (props: LiveAssemblyRoomProps) => React.ReactNode;
}

export const AssemblyRoomPage: React.FC<AssemblyRoomPageProps> = ({
  renderRoom,
  ...roomProps
}) => {
  return (
    <div className="space-y-4" data-package-4b-host="LiveAssemblyRoom">
      {renderRoom ? renderRoom(roomProps) : <LiveAssemblyRoom {...roomProps} />}
    </div>
  );
};

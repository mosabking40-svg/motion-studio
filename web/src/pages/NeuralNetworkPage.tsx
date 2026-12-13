import React from "react";
import { LiveNeuralPipelineCanvas } from "../components/neural/LiveNeuralPipelineCanvas";
import type { LiveNeuralPipelineCanvasProps } from "../types/atharStudio";

interface NeuralNetworkPageProps extends LiveNeuralPipelineCanvasProps {
  /**
   * Package 4B drop-in mount slot for `LiveNeuralPipelineCanvas`.
   * Defaults to rendering `<LiveNeuralPipelineCanvas />` with live telemetry & SVG topology.
   */
  renderCanvas?: (props: LiveNeuralPipelineCanvasProps) => React.ReactNode;
}

export const NeuralNetworkPage: React.FC<NeuralNetworkPageProps> = ({
  renderCanvas,
  ...canvasProps
}) => {
  return (
    <div className="space-y-4" data-package-4b-host="LiveNeuralPipelineCanvas">
      {renderCanvas ? (
        renderCanvas(canvasProps)
      ) : (
        <LiveNeuralPipelineCanvas {...canvasProps} />
      )}
    </div>
  );
};

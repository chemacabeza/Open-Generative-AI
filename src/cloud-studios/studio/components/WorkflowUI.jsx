"use client";

import "../../workflow-builder/styles.css";
import React, { useEffect } from "react";
import { WorkflowBuilder } from "../../workflow-builder";
import "reactflow/dist/style.css";
import "react-toastify/dist/ReactToastify.css";


const WorkflowUI = ({
  apiKey,
  workflowId,
  initialNodeSchemas,
  initialWorkflowData,
  onGenerationStart,
  onGenerationEnd,
  onGenerationComplete,
  onGenerationError,
}) => {
  useEffect(() => {
    sessionStorage.setItem("fromWorkflowBuilder", "true");
  }, []);

  return (
    <div className="studio-workflow-builder dark h-full w-full bg-black"><div className="dark h-full w-full">
      <WorkflowBuilder
        apiKey={apiKey}
        workflowId={workflowId}
        initialNodeSchemas={initialNodeSchemas}
        initialWorkflowData={initialWorkflowData}
        costType="dollars"
        onGenerationStart={onGenerationStart}
        onGenerationEnd={onGenerationEnd}
        onGenerationComplete={onGenerationComplete}
        onGenerationError={onGenerationError}
      />
    </div></div>
  );
};

export default WorkflowUI;

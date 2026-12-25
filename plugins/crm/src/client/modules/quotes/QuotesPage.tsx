import React from 'react';
import { WorkbenchPage } from '@soundworkbench/workbench-kit/patterns';
import { QuotesWorkspace, type QuotesWorkspaceProps } from './QuotesWorkspace';
import { quotesStyles } from './styles';

export function QuotesPage(props: QuotesWorkspaceProps) {
  return (
    <WorkbenchPage>
      <style>{quotesStyles}</style>
      <QuotesWorkspace {...props} />
    </WorkbenchPage>
  );
}

export default QuotesPage;

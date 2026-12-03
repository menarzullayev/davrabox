import { QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { App } from './App';
import { createQueryClient } from './data/freshness';
import { installOrgHeader } from './platform/org';

installOrgHeader(); // every signed-in call carries the organisation this browser picked (multi-organisation accounts)

/** The application with its data layer (decisions 67-69). A separate module so the landing page does not load the query library. */
export default function AppWithData() {
  const [client] = useState(createQueryClient);
  return (
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>
  );
}

import { installOwnedFixtureEnvironment } from './fixtures/owned-fixture-environment';

// Setup runs in each isolated test-file context. Never import a historical producer/reference root.
installOwnedFixtureEnvironment();

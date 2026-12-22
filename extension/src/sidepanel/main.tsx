import '../styles.css';
import { createLiveClient } from '@pricepilot/shared';
import { mount } from '../components/ExtensionRoot';
import { SidePanel } from './SidePanel';

mount(<SidePanel client={createLiveClient()} />);

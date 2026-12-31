import { create } from 'zustand';
import { databaseService, type Staff } from '../lib/database';
import { useAuthStore } from './useAuthStore';
import { apiCreateWorkspaceStaff, apiDeleteWorkspaceStaff, apiGetWorkspaceStaff, apiUpdateWorkspaceStaff } from '../lib/apiService';

// Helper to get current branch context
const getBranchContext = () => {
  const { selectedBranchId, user } = useAuthStore.getState();
  return {
    branchId: selectedBranchId || user?.branchId || '',
    tenantId: user?.tenantId || '',
    isAllBranches: selectedBranchId === 'all'
  };
};

interface StaffStore {
  staff: Staff[];
  loading: boolean;
  error: string | null;
  
  // Actions
  fetchStaff: () => Promise<void>;
  addStaff: (staff: Omit<Staff, 'id'>) => Promise<void>;
  updateStaff: (id: number, updates: Partial<Staff>) => Promise<void>;
  deleteStaff: (id: number) => Promise<void>;
  getStaffById: (id: number) => Staff | undefined;
  getActiveStaff: () => Staff[];
  getStaffByRole: (role: Staff['role']) => Staff[];
}

export const useStaffStore = create<StaffStore>((set, get) => ({
  staff: [],
  loading: false,
  error: null,

  fetchStaff: async () => {
    set({ loading: true, error: null });
    try {
      const { branchId, isAllBranches } = getBranchContext();
      try {
        const remote = await apiGetWorkspaceStaff(isAllBranches ? 'all' : branchId);
        const staff = remote.map((member: any) => ({ ...member, createdAt: new Date(member.createdAt), updatedAt: new Date(member.updatedAt), lastLogin: member.lastLogin ? new Date(member.lastLogin) : undefined }));
        set({ staff, loading: false });
        return;
      } catch { /* offline fallback */ }
      let staff = await databaseService.getDatabase().staff.toArray();
      
      // Filter by branch unless viewing all branches
      if (!isAllBranches && branchId) {
        staff = staff.filter(s => s.branchId === branchId);
      }
      
      set({ staff, loading: false });
    } catch (error) {
      set({ error: 'Failed to fetch staff', loading: false });
      console.error('Error fetching staff:', error);
    }
  },

  addStaff: async (staffData) => {
    set({ loading: true, error: null });
    try {
      const { branchId, tenantId } = getBranchContext();
      const staffWithContext = {
        ...staffData,
        branchId: staffData.branchId || branchId,
        tenantId: staffData.tenantId || tenantId,
      };
      let id: number;
      try { const remote = await apiCreateWorkspaceStaff(staffWithContext); id = Number(remote.id); }
      catch { id = await databaseService.getDatabase().staff.add(staffWithContext); }
      const newStaff = { ...staffWithContext, id };
      set((state) => ({ 
        staff: [...state.staff, newStaff], 
        loading: false 
      }));
    } catch (error) {
      set({ error: 'Failed to add staff', loading: false });
      console.error('Error adding staff:', error);
    }
  },

  updateStaff: async (id, updates) => {
    set({ loading: true, error: null });
    try {
      try { await apiUpdateWorkspaceStaff(id, updates); } catch { await databaseService.getDatabase().staff.update(id, updates); }
      set((state) => ({
        staff: state.staff.map((s) => 
          s.id === id ? { ...s, ...updates } : s
        ),
        loading: false
      }));
    } catch (error) {
      set({ error: 'Failed to update staff', loading: false });
      console.error('Error updating staff:', error);
    }
  },

  deleteStaff: async (id) => {
    set({ loading: true, error: null });
    try {
      try { await apiDeleteWorkspaceStaff(id); } catch { await databaseService.getDatabase().staff.delete(id); }
      set((state) => ({
        staff: state.staff.filter((s) => s.id !== id),
        loading: false
      }));
    } catch (error) {
      set({ error: 'Failed to delete staff', loading: false });
      console.error('Error deleting staff:', error);
    }
  },

  getStaffById: (id) => {
    return get().staff.find((s) => s.id === id);
  },

  getActiveStaff: () => {
    return get().staff.filter((s) => s.isActive);
  },

  getStaffByRole: (role) => {
    return get().staff.filter((s) => s.role === role);
  }
}));

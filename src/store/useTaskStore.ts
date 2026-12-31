import { create } from 'zustand';
import { databaseService } from '../lib/database';
import { useAuthStore } from './useAuthStore';
import { apiCreateWorkspaceStaff, apiCreateWorkspaceTask, apiDeleteWorkspaceStaff, apiDeleteWorkspaceTask, apiGetWorkspaceStaff, apiGetWorkspaceTasks, apiUpdateWorkspaceStaff, apiUpdateWorkspaceTask } from '../lib/apiService';
import type { Task, Staff } from '../lib/database';

// Helper to get current branch context
const getBranchContext = () => {
  const { selectedBranchId, user } = useAuthStore.getState();
  return {
    branchId: selectedBranchId || user?.branchId || '',
    tenantId: user?.tenantId || '',
    isAllBranches: selectedBranchId === 'all'
  };
};

interface TaskStats {
  total: number;
  todo: number;
  inProgress: number;
  completed: number;
  overdue: number;
  byPriority: {
    urgent: number;
    high: number;
    medium: number;
    low: number;
  };
  byType: {
    'follow-up': number;
    inventory: number;
    support: number;
    billing: number;
    general: number;
  };
}

interface TaskStore {
  tasks: Task[];
  staff: Staff[];
  currentUser: Staff | null;
  isLoading: boolean;
  
  // Actions
  loadTasks: () => Promise<void>;
  loadStaff: () => Promise<void>;
  setCurrentUser: (userId: number) => Promise<void>;
  
  // Task CRUD
  createTask: (task: Omit<Task, 'id' | 'createdAt' | 'updatedAt'>) => Promise<number>;
  updateTask: (id: number, updates: Partial<Task>) => Promise<void>;
  deleteTask: (id: number) => Promise<void>;
  completeTask: (id: number) => Promise<void>;
  
  // Task filtering
  getTasksByStatus: (status: string) => Task[];
  getTasksByAssignee: (assignedTo: number) => Task[];
  getOverdueTasks: () => Task[];
  getTasksByType: (type: string) => Task[];
  
  // Analytics
  getTaskStats: () => TaskStats;
  
  // Staff management
  createStaff: (staff: Omit<Staff, 'id' | 'createdAt' | 'updatedAt'>) => Promise<number>;
  updateStaff: (id: number, updates: Partial<Staff>) => Promise<void>;
  deleteStaff: (id: number) => Promise<void>;
}

export const useTaskStore = create<TaskStore>((set, get) => ({
  tasks: [],
  staff: [],
  currentUser: null,
  isLoading: false,

  loadTasks: async () => {
    set({ isLoading: true });
    try {
      const { branchId, isAllBranches } = getBranchContext();
      try {
        const remote = await apiGetWorkspaceTasks(isAllBranches ? 'all' : branchId);
        set({ tasks: remote.map((task: any) => ({ ...task, dueDate: new Date(task.dueDate), completedDate: task.completedDate ? new Date(task.completedDate) : undefined, createdAt: new Date(task.createdAt), updatedAt: new Date(task.updatedAt) })) });
        return;
      } catch { /* retain offline IndexedDB fallback */ }
      const db = databaseService.getDatabase();
      let tasks = await db.tasks.orderBy('createdAt').reverse().toArray();
      
      // Filter by branch unless viewing all branches
      if (!isAllBranches && branchId) {
        tasks = tasks.filter(task => task.branchId === branchId);
      }
      
      set({ tasks });
    } catch (error) {
      console.error('Failed to load tasks:', error);
    } finally {
      set({ isLoading: false });
    }
  },

  loadStaff: async () => {
    try {
      const { branchId, isAllBranches } = getBranchContext();
      try {
        const remote = await apiGetWorkspaceStaff(isAllBranches ? 'all' : branchId);
        set({ staff: remote.map((member: any) => ({ ...member, createdAt: new Date(member.createdAt), updatedAt: new Date(member.updatedAt), lastLogin: member.lastLogin ? new Date(member.lastLogin) : undefined })) });
        return;
      } catch { /* retain offline IndexedDB fallback */ }
      const db = databaseService.getDatabase();
      let staff = await db.staff.where('isActive').equals(1).toArray();
      
      // Filter by branch unless viewing all branches
      if (!isAllBranches && branchId) {
        staff = staff.filter(s => s.branchId === branchId);
      }
      
      set({ staff });
    } catch (error) {
      console.error('Failed to load staff:', error);
    }
  },

  setCurrentUser: async (userId: number) => {
    try {
      const db = databaseService.getDatabase();
      const user = await db.staff.get(userId);
      if (user) {
        set({ currentUser: user });
        await db.staff.update(userId, { lastLogin: new Date() });
      }
    } catch (error) {
      console.error('Failed to set current user:', error);
    }
  },

  createTask: async (taskData) => {
    try {
      const db = databaseService.getDatabase();
      const currentUser = get().currentUser;
      const { branchId, tenantId } = getBranchContext();
      
      const task: Omit<Task, 'id'> = {
        ...taskData,
        branchId: taskData.branchId || branchId,
        tenantId: taskData.tenantId || tenantId,
        createdAt: new Date(),
        updatedAt: new Date(),
        createdBy: currentUser?.id || 1
      };

      let id: number;
      try {
        const remote = await apiCreateWorkspaceTask(task);
        id = Number(remote.id);
      } catch {
        id = await db.tasks.add(task);
      }
      
      // Reload tasks
      await get().loadTasks();
      
      return id;
    } catch (error) {
      console.error('Failed to create task:', error);
      throw error;
    }
  },

  updateTask: async (id, updates) => {
    try {
      const db = databaseService.getDatabase();
      try { await apiUpdateWorkspaceTask(id, updates); } catch { await db.tasks.update(id, { ...updates, updatedAt: new Date() }); }
      
      // Reload tasks
      await get().loadTasks();
    } catch (error) {
      console.error('Failed to update task:', error);
      throw error;
    }
  },

  deleteTask: async (id) => {
    try {
      const db = databaseService.getDatabase();
      try { await apiDeleteWorkspaceTask(id); } catch { await db.tasks.delete(id); }
      
      // Reload tasks
      await get().loadTasks();
    } catch (error) {
      console.error('Failed to delete task:', error);
      throw error;
    }
  },

  completeTask: async (id) => {
    try {
      const db = databaseService.getDatabase();
      try { await apiUpdateWorkspaceTask(id, { status: 'completed', completedDate: new Date() }); } catch { await db.tasks.update(id, { status: 'completed', completedDate: new Date(), updatedAt: new Date() }); }
      
      // Reload tasks
      await get().loadTasks();
    } catch (error) {
      console.error('Failed to complete task:', error);
      throw error;
    }
  },

  getTasksByStatus: (status) => {
    return get().tasks.filter(task => task.status === status);
  },

  getTasksByAssignee: (assignedTo) => {
    return get().tasks.filter(task => task.assignedTo === assignedTo);
  },

  getOverdueTasks: () => {
    const now = new Date();
    return get().tasks.filter(task => 
      task.dueDate && 
      task.dueDate < now && 
      task.status !== 'completed' && 
      task.status !== 'cancelled'
    );
  },

  getTasksByType: (type) => {
    return get().tasks.filter(task => task.type === type);
  },

  getTaskStats: () => {
    const tasks = get().tasks;
    const now = new Date();
    
    const stats: TaskStats = {
      total: tasks.length,
      todo: 0,
      inProgress: 0,
      completed: 0,
      overdue: 0,
      byPriority: {
        urgent: 0,
        high: 0,
        medium: 0,
        low: 0
      },
      byType: {
        'follow-up': 0,
        inventory: 0,
        support: 0,
        billing: 0,
        general: 0
      }
    };

    tasks.forEach(task => {
      // Status counts
      if (task.status === 'pending') stats.todo++;
      else if (task.status === 'in-progress') stats.inProgress++;
      else if (task.status === 'completed') stats.completed++;

      // Overdue count
      if (task.dueDate && task.dueDate < now && 
          task.status !== 'completed' && task.status !== 'cancelled') {
        stats.overdue++;
      }

      // Priority counts
      stats.byPriority[task.priority]++;

      // Type counts
      stats.byType[task.type]++;
    });

    return stats;
  },

  createStaff: async (staffData) => {
    try {
      const staff: Omit<Staff, 'id'> = {
        ...staffData,
        createdAt: new Date(),
        updatedAt: new Date()
      };

      let id: number;
      try { const remote = await apiCreateWorkspaceStaff(staff); id = Number(remote.id); }
      catch { id = await databaseService.getDatabase().staff.add(staff); }
      
      // Reload staff
      await get().loadStaff();
      
      return id;
    } catch (error) {
      console.error('Failed to create staff:', error);
      throw error;
    }
  },

  updateStaff: async (id, updates) => {
    try {
      try { await apiUpdateWorkspaceStaff(id, updates); } catch { await databaseService.getDatabase().staff.update(id, { ...updates, updatedAt: new Date() }); }
      
      // Reload staff
      await get().loadStaff();
    } catch (error) {
      console.error('Failed to update staff:', error);
      throw error;
    }
  },

  deleteStaff: async (id) => {
    try {
      try { await apiUpdateWorkspaceStaff(id, { isActive: false }); } catch { await databaseService.getDatabase().staff.update(id, { isActive: false }); }
      
      // Reload staff
      await get().loadStaff();
    } catch (error) {
      console.error('Failed to delete staff:', error);
      throw error;
    }
  }
}));

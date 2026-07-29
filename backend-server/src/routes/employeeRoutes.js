const express = require('express');
const router = express.Router();
const employeeController = require('../controllers/employeeController');
const { authenticateMerchant } = require('../middleware/authMiddleware');
const validators = require('../middleware/validators');

// All routes require merchant authentication
router.use(authenticateMerchant);

// POST /api/employees
router.post('/', validators.createEmployee, employeeController.create);

// GET /api/employees
router.get('/', employeeController.list);

// GET /api/employees/locations (latest locations for map)
router.get('/locations', employeeController.getLatestLocations);

// GET /api/employees/:id
router.get('/:id', validators.getEmployeeById, employeeController.getById);

// PATCH /api/employees/:id/status
router.patch('/:id/status', validators.updateEmployeeStatus, employeeController.updateStatus);

// PUT /api/employees/:id (update name, phone, region)
router.put('/:id', validators.updateEmployee, employeeController.update);

// DELETE /api/employees/:id
router.delete('/:id', validators.deleteEmployee, employeeController.delete);

// POST /api/employees/:id/reset-password — merchant resets employee password
router.post('/:id/reset-password', validators.resetEmployeePassword, employeeController.resetPassword);

module.exports = router;

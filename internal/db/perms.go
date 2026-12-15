package db

type permission struct {
	name, desc, category string
}

var permissions = []permission{
	{"view_index", "View Home/Index page", "View"},
	{"view_devices", "View Devices page", "View"},
	{"view_device", "View Device details", "View"},
	{"view_subnet", "View Subnet details", "View"},
	{"view_racks", "View Racks page", "View"},
	{"view_rack", "View Rack details", "View"},
	{"view_audit", "View Audit Log", "View"},
	{"view_admin", "View Admin panel", "View"},
	{"view_users", "View Users page", "View"},
	{"view_dhcp", "View DHCP configuration", "View"},
	{"add_device", "Add new device", "Device"},
	{"edit_device", "Edit device (rename, description)", "Device"},
	{"delete_device", "Delete device", "Device"},
	{"add_device_ip", "Add IP address to device", "Device"},
	{"remove_device_ip", "Remove IP address from device", "Device"},
	{"add_subnet", "Add new subnet", "Subnet"},
	{"edit_subnet", "Edit subnet (name, CIDR, site)", "Subnet"},
	{"delete_subnet", "Delete subnet", "Subnet"},
	{"export_subnet_csv", "Export subnet as CSV", "Subnet"},
	{"add_rack", "Add new rack", "Rack"},
	{"delete_rack", "Delete rack", "Rack"},
	{"add_device_to_rack", "Add device to rack", "Rack"},
	{"remove_device_from_rack", "Remove device from rack", "Rack"},
	{"add_nonnet_device_to_rack", "Add non-networked device to rack", "Rack"},
	{"export_rack_csv", "Export rack as CSV", "Rack"},
	{"configure_dhcp", "Configure DHCP pools", "DHCP"},
	{"view_tags", "View tags", "Tag"},
	{"add_tag", "Add new tag", "Tag"},
	{"edit_tag", "Edit tag", "Tag"},
	{"delete_tag", "Delete tag", "Tag"},
	{"assign_device_tag", "Assign tag to device", "Tag"},
	{"remove_device_tag", "Remove tag from device", "Tag"},
	{"view_custom_fields", "View custom fields", "Custom Fields"},
	{"manage_custom_fields", "Manage custom fields (add, edit, delete)", "Custom Fields"},
	{"manage_users", "Manage users (add, edit, delete)", "Admin"},
	{"manage_roles", "Manage roles and permissions", "Admin"},
	{"view_settings", "View Settings page", "Admin"},
	{"manage_settings", "Manage organisation settings", "Admin"},
	{"use_mcp", "Connect to the MCP server", "API"},
}

var userPermissions = []string{
	"view_index", "view_devices", "view_device", "view_subnet", "view_racks", "view_rack",
	"view_audit", "view_dhcp",
	"add_device", "edit_device", "delete_device", "add_device_ip", "remove_device_ip",
	"add_subnet", "edit_subnet", "delete_subnet", "export_subnet_csv",
	"add_rack", "delete_rack", "add_device_to_rack", "remove_device_from_rack",
	"add_nonnet_device_to_rack", "export_rack_csv",
	"configure_dhcp",
	"view_tags", "add_tag", "edit_tag", "delete_tag", "assign_device_tag", "remove_device_tag",
	"view_custom_fields", "manage_custom_fields",
}

var viewPermissions = []string{
	"view_index", "view_devices", "view_device", "view_subnet", "view_racks", "view_rack",
	"view_audit", "view_dhcp", "view_tags", "view_custom_fields",
}

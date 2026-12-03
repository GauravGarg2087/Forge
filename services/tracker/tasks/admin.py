from django.contrib import admin

from .models import (
    Activity,
    Comment,
    Handoff,
    Milestone,
    Project,
    ProjectMembership,
    Task,
)


admin.site.register(Project)
admin.site.register(ProjectMembership)
admin.site.register(Milestone)
admin.site.register(Task)
admin.site.register(Handoff)
admin.site.register(Comment)
admin.site.register(Activity)

import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthenticatedActor } from '../../common/auth-types';
import { RolesGuard } from '../../common/authorization.guards';
import { CurrentActor } from '../../common/current-actor.decorator';
import { UnifiedSearchQueryDto } from './search.dto';
import { SearchService } from './search.service';

@ApiTags('search')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt'), RolesGuard)
@Controller({ path: 'search', version: '1' })
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Get()
  @ApiOperation({ summary: 'Role-filtered unified search across doctors, patients and medicines' })
  search(@CurrentActor() actor: AuthenticatedActor, @Query() query: UnifiedSearchQueryDto) {
    return this.searchService.search(actor, query);
  }
}
